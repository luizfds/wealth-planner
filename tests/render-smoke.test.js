import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../src/state.js";
import { categoryIconHtml, categoryColorClass } from "../src/lib/caticons.js";
import { modernPlainRowHtml, modernRowShellHtml, optionsHtml, historyTrendHtml } from "../src/lib/ledger-table.js";
import { transactionAccountOptionsHtml, budgetLineOptgroupsHtml, quickLogChipOrder, sortedCategories } from "../src/components/expenses-lines.js";
import { categoryChartHtml, categoryLookPickerHtml } from "../src/components/expenses-categories.js";
import { lineMatchesFilter } from "../src/components/expenses-quicklog.js";
import { todaysMixHtml } from "../src/components/assets.js";
import { sparklineHtml, sparklinePlaceholderHtml, dateAxisFormat } from "../src/lib/charts.js";
import { parseAmountInput, localDateStr } from "../src/lib/format.js";
import { transactionSummaryText } from "../src/components/expenses-lines.js";
import { openQuickLog, closeQuickLog, setQuickLogLink, setQuickLogSign, setQuickLogRefundOf, submitQuickLog, quickLogRefundChipsHtml, quickLog } from "../src/components/expenses-quicklog.js";
import { tripPending } from "../src/calc/trips.js";
import { rangeByKey, rangeLabel, rangeStartDate, withinRange, bestFitRange, timeRangeControlHtml } from "../src/lib/timerange.js";
import { listToolbarHtml, listActionsHtml } from "../src/lib/listtoolbar.js";


test("the import chooser lists destinations and separates household replacement", async () => {
  const {importChooserHtml,importChoices}=await import('../src/components/importchooser.js');
  const html=importChooserHtml({people:1,properties:1,shares:1});
  const choices=importChoices({people:1,properties:1,shares:1});
  assert.equal(choices.length,9);
  assert.equal(new Set(choices.map(c=>c.key)).size,9);
  for(const c of choices){ assert.ok(c.page&&c.target&&c.description); assert.ok(html.includes('data-import-choice="'+c.key+'"')); }
  assert.match(html,/Replace this household/);
  assert.match(html,/Replaces household data after the existing confirmation/);
  assert.match(html,/no file is read here/);
  assert.doesNotMatch(html,/NaN|undefined/);
  const empty=importChoices({});
  assert.equal(empty.find(c=>c.key==='payslip').target,'#addPersonBtn');
  assert.equal(empty.find(c=>c.key==='property').target,'#addPropertyBtn');
  assert.equal(empty.find(c=>c.key==='prices').target,'[data-add="holding"]');
  assert.match(importChooserHtml({}),/Add an investment property first/);
});

test('list toolbar and actions render named controls and an escaped title', () => {
  const menu = listActionsHtml('Holding tools', '<button type="button">Prices</button>');
  const html = listToolbarHtml('Shares <test>', '$100', menu);
  assert.match(html, /Shares &lt;test/);
  assert.match(html, /aria-label="Holding tools"/);
  assert.match(html, /data-overflow-menu hidden/);
  assert.doesNotMatch(html, /undefined|NaN/);
});

// Why this file exists.
//
// Twice in one sitting this suite went fully green over a page that did not render at all:
//
//   1. `merchantKey` imported from the wrong module — the whole bank-import component failed to
//      load, and the page was dead.
//   2. `lineIdAttr(item)` called inside modernRowShellHtml(), which takes (section, idx, opts) and
//      has no `item` in scope — every budget row threw, and the Expenses list was empty.
//
// Both passed `node --check`. Both passed every test. Both were caught only by opening a browser.
// The reason is that the suite tested `calc/` — pure arithmetic — and never once *called* the
// functions that build the app's HTML.
//
// It turns out most of those builders are pure string functions: they take data and return markup,
// touching no DOM. So they can be called straight from the test runner, with no jsdom, no bundler
// and no new dependency — which matters, because "no dependencies, no build step" is the point of
// this project.
//
// These tests deliberately assert almost nothing about *what* the markup says. Pinning exact HTML
// would make every copy change a test failure and teach whoever comes next to stop reading them.
// What they assert is that the function runs and returns markup — which is precisely, and only,
// what was broken both times.

function ledgerItem(overrides){
  return Object.assign({
    id: "e1", what: "Groceries", classification: "Needs", category: "Groceries",
    account: "Everyday", amount: 430, freq: "Weekly", irregular: false, dueMonth: null,
    history: []
  }, overrides || {});
}

test("modernPlainRowHtml builds a budget row without a DOM", function(){
  // The exact call the Expenses page makes for every one of its rows. This is the one that broke.
  var html = modernPlainRowHtml(ledgerItem(), 0, "shared", {}, {
    showClass: true, showDone: true, categories: state.categories, activeScenario: state.activeScenario
  });
  assert.equal(typeof html, "string");
  assert.ok(html.indexOf('class="m-row') !== -1, "should produce a row element");
  assert.ok(html.indexOf('data-section="shared"') !== -1);
  assert.ok(html.indexOf('data-line-id="e1"') !== -1, "an item with an id is addressable from outside the list");
});

test("modernPlainRowHtml survives an item with nothing filled in", function(){
  // A row created by "+ Add expense" before the user types anything, and a row from an old save
  // that predates half these fields. Neither should be able to throw.
  var bare = modernPlainRowHtml({ what: "", amount: 0, freq: "Monthly" }, 0, "shared", {}, {});
  assert.ok(bare.indexOf('class="m-row') !== -1);
  assert.ok(bare.indexOf("data-line-id") === -1, "no id means no id attribute, not undefined");
  var empty = modernPlainRowHtml({}, 3, "shared", {}, { showClass: true });
  assert.equal(typeof empty, "string");
});

test("modernPlainRowHtml renders an open row, a computed row and every section it serves", function(){
  // Each of these takes a different branch through the shell, and only one of them is exercised by
  // the default case above.
  var open = modernPlainRowHtml(ledgerItem(), 0, "shared", { "shared:0": true }, { showClass: true });
  assert.ok(open.indexOf("m-row open") !== -1, "an open row renders its edit panel");
  var computed = modernPlainRowHtml(ledgerItem({ computed: true, computedNote: "from the loan" }), 1, "home:Renting", {}, {});
  assert.ok(computed.indexOf("computed") !== -1);
  ["shared", "income", "home:Renting", "propinc:p1", "propexp:p1", "tx"].forEach(function(section){
    var html = modernPlainRowHtml(ledgerItem(), 2, section, {}, { showClass: section !== "income" });
    assert.ok(html.indexOf('data-section="' + section + '"') !== -1, "section " + section + " renders");
  });
});

test("modernRowShellHtml runs with only the arguments it actually declares", function(){
  // The second bug, exactly: this function takes (section, idx, openState, summary, edit, opts) and
  // reached for an `item` that was never passed to it.
  var shell = modernRowShellHtml("shared", 0, {}, "<span>summary</span>", "<div>edit</div>", {});
  assert.ok(shell.indexOf('data-section="shared"') !== -1);
  assert.ok(shell.indexOf("data-line-id") === -1, "no lineId in opts means the attribute is simply absent");
  var withId = modernRowShellHtml("shared", 0, {}, "<span>s</span>", "", { lineId: "e9", computed: true });
  assert.ok(withId.indexOf('data-line-id="e9"') !== -1);
});

test("optionsHtml and historyTrendHtml handle empty and populated inputs", function(){
  assert.ok(optionsHtml(["Monthly", "Weekly"], "Weekly").indexOf("selected") !== -1);
  assert.equal(typeof optionsHtml([], ""), "string");
  assert.equal(typeof historyTrendHtml({ history: [] }), "string");
  assert.equal(typeof historyTrendHtml({}), "string", "an item with no history array at all");
  assert.equal(typeof historyTrendHtml({ history: [{ date: "2026-01-01", value: 100 }, { date: "2026-06-01", value: 140 }] }), "string");
});

test("categoryChartHtml handles one group, many groups, and a negative one", function(){
  // The negative case is the one that had real geometry consequences (refunds), so it stays pinned
  // here as well as in its own test.
  assert.equal(categoryChartHtml([{ key: "Groceries", monthly: 300 }], "/mo"), "", "one group is not a breakdown");
  var many = categoryChartHtml([{ key: "Groceries", monthly: 300 }, { key: "Transport", monthly: 150 }], "/mo");
  assert.ok(many.indexOf("rule-seg") !== -1);
  var withNegative = categoryChartHtml([
    { key: "Groceries", monthly: 300 }, { key: "Transport", monthly: 150 }, { key: "Clothing", monthly: -40 }
  ], "/mo");
  assert.ok(withNegative.indexOf("is-credit") !== -1, "a net-refund category is labelled, not drawn as a slice");
  assert.ok(withNegative.indexOf("width:-") === -1, "and never given a negative width");
  assert.equal(categoryChartHtml([], "/mo"), "");
});

test("a category wears its colour and icon on a row, in a chart and in its picker (item 187)", function(){
  var icon = categoryIconHtml("Groceries");
  assert.match(icon, /class="cat-icon cat-c-\d+"/);
  assert.match(icon, /<svg[^>]*aria-hidden="true"/);
  var chart = categoryChartHtml([{ key: "Groceries", monthly: 300 }, { key: "Transport", monthly: 150 }], "/mo");
  assert.ok(chart.indexOf("rule-seg cat-seg " + categoryColorClass("Groceries")) !== -1, "the slice is the category's colour");
  state.categories = ["Groceries"];
  state.categoryLooks = { Groceries: { color: 6 } };
  var picker = categoryLookPickerHtml("Groceries", 0);
  assert.equal((picker.match(/data-cat-color=/g) || []).length, 12);
  assert.match(picker, /cat-swatch cat-c-6 is-on/);
  assert.match(picker, /data-cat-look-reset/, "a picked look can go back to the default");
  state.categoryLooks = {};
});

test("todaysMixHtml builds the composition bar, and refuses to when there is nothing to divide", function(){
  var buckets = [
    { key: "Super", colorClass: "series-color-0", records: [{ history: [], current: 142300 }] },
    { key: "Cash", colorClass: "series-color-2", records: [{ history: [], current: 2400 }] }
  ];
  var html = todaysMixHtml(buckets, "2026-09-12");
  assert.ok(html.indexOf("rule-seg series-color-0") !== -1, "a series-coloured segment per bucket");
  assert.ok(html.indexOf("rule-swatch series-color-2") !== -1, "and a matching legend swatch");
  assert.ok(html.indexOf("width:-") === -1);
  // A bucket holding nothing today is dropped rather than drawn as a zero-width sliver with a
  // legend entry nobody can point at.
  assert.ok(todaysMixHtml(buckets.concat([{ key: "Shares", colorClass: "series-color-1", records: [] }]), "2026-09-12")
    .indexOf("series-color-1") === -1);
  assert.equal(todaysMixHtml([], "2026-09-12"), "");
  assert.equal(todaysMixHtml([{ key: "Cash", colorClass: "series-color-2", records: [{ history: [], current: 0 }] }], "2026-09-12"), "",
    "nothing owned is not a pie chart of nothing");
});

test("the sparkline survives empty, single-point and flat histories", function(){
  // Every one of these is a real state of a new save: nothing logged, one snapshot, or a value that
  // hasn't moved. A divide-by-zero here draws a broken line rather than throwing, so "it didn't
  // error" is not evidence — the assertion is on the coordinates.
  assert.equal(sparklineHtml([]), "", "nothing to draw yet");
  assert.equal(sparklineHtml([{ date: "2026-01-01", value: 10 }]), "", "one point is not a trend");
  var flat = sparklineHtml([{ date: "2026-01-01", value: 10 }, { date: "2026-02-01", value: 10 }]);
  assert.ok(flat.indexOf("NaN") === -1, "a flat series divides by a zero range");
  var real = sparklineHtml([{ date: "2026-01-01", value: 10 }, { date: "2026-02-01", value: 40 }]);
  assert.ok(real.indexOf("NaN") === -1 && real.indexOf("<svg") !== -1);
  assert.equal(typeof sparklinePlaceholderHtml(), "string");
});

// renderLineChart() is deliberately NOT here: it takes a container element and builds its output
// with document.createElement, so it cannot run in this runner. Stubbing a document for it would
// buy a passing test and no real confidence — that one is verified by driving the app, which is
// the right tool for a function whose whole job is touching the DOM.

// ---------------- The shared time-range control ----------------

test("rangeStartDate is unbounded for All and a real date for every fixed window", function(){
  // null means "no lower bound", which callers must treat as unbounded rather than as today —
  // reading it as a date would silently hide everything.
  assert.equal(rangeStartDate(rangeByKey("all"), { today: "2026-09-12" }), null);
  assert.equal(rangeStartDate(rangeByKey("1d"), { today: "2026-09-12" }), "2026-09-11");
  assert.equal(rangeStartDate(rangeByKey("1m"), { today: "2026-09-12" }), "2026-08-13");
  assert.equal(rangeStartDate(rangeByKey("1y"), { today: "2026-09-12" }), "2025-09-12");
  // A window that crosses a month and a year boundary, which naive date arithmetic gets wrong.
  assert.equal(rangeStartDate(rangeByKey("3m"), { today: "2026-01-15" }), "2025-10-17");
});

test("the YTD window starts at the household's own year, not January", function(){
  // The household year is a preference — on the financial basis a "year to date" figure measured
  // from 1 January is simply a different number, which is why the caller passes the boundary in.
  assert.equal(rangeStartDate(rangeByKey("ytd"), { today: "2026-09-12", yearStart: "2026-07-01" }), "2026-07-01");
  assert.equal(rangeLabel(rangeByKey("ytd"), "financial"), "FYTD");
  assert.equal(rangeLabel(rangeByKey("ytd"), "calendar"), "YTD");
});

test("withinRange keeps what's inside, drops what's outside, and drops undated rows", function(){
  var rows = [
    { date: "2026-09-10", amount: 1 },
    { date: "2026-01-02", amount: 2 },
    { date: "", amount: 3 },
    { amount: 4 }
  ];
  var recent = withinRange(rows, rangeByKey("1m"), { today: "2026-09-12" });
  assert.deepEqual(recent.map(function(r){ return r.amount; }), [1]);
  // A row that can't say when it happened cannot honestly appear under "the last 3 months" —
  // but it must still survive "All", or it would be unreachable from the list entirely.
  var all = withinRange(rows, rangeByKey("all"), { today: "2026-09-12" });
  assert.deepEqual(all.map(function(r){ return r.amount; }), [1, 2],
    "undated rows are dropped even by All — they have no place on a dated axis");
});

test("dateAxisFormat picks days inside a quarter and months beyond it", function(){
  // "Aug 2026 / Sep 2026" is the whole axis of a four-week window, which is no axis at all — and
  // the range controls mean one chart now spans a week or a decade depending on the button.
  var day = 86400000;
  var short_ = dateAxisFormat([{ x: Date.UTC(2026, 7, 24) }, { x: Date.UTC(2026, 8, 12) }]);
  assert.ok(/\d/.test(short_(Date.UTC(2026, 8, 12))));
  assert.ok(short_(Date.UTC(2026, 8, 12)).indexOf("2026") === -1, "a three-week span doesn't need the year");
  var long_ = dateAxisFormat([{ x: Date.UTC(2025, 6, 31) }, { x: Date.UTC(2026, 8, 12) }]);
  assert.ok(long_(Date.UTC(2026, 8, 12)).indexOf("2026") !== -1, "a 13-month span does");
  // Exactly at the boundary, and with too few points to have a span at all.
  assert.ok(dateAxisFormat([{ x: 0 }, { x: 100 * day }])(0).indexOf("1970") === -1, "100 days is still short");
  assert.equal(typeof dateAxisFormat([])(0), "string");
  assert.equal(typeof dateAxisFormat(null)(0), "string");
});

test("bestFitRange opens a chart where its observations actually are", function(){
  var at = { today: "2026-09-12" };
  // A realistic shape: one super reading from July 2025, then a fortnight of daily share
  // logs. "All" spends 95% of the x-axis on the period before anything but super was tracked.
  var clustered = ["2025-07-31", "2026-08-31", "2026-09-07", "2026-09-08", "2026-09-09",
                   "2026-09-10", "2026-09-11", "2026-09-12"];
  assert.equal(bestFitRange(clustered, at), "1w", "six of eight points sit inside the last week");
  // The ordinary case — a year of even monthly logs — has no window better than all of it.
  var monthly = [];
  for(var m = 0; m < 12; m++) monthly.push("2025-" + String(m + 1).padStart(2, "0") + "-01");
  assert.equal(bestFitRange(monthly.concat(["2026-09-12"]), at), "all");
  // Too few points to be framing anything.
  assert.equal(bestFitRange(["2026-09-11", "2026-09-12"], at), "all");
  assert.equal(bestFitRange([], at), "all");
  assert.equal(bestFitRange(null, at), "all");
});

test("timeRangeControlHtml marks the selection and can omit windows", function(){
  var html = timeRangeControlHtml("3m", "tx-range", { omit: ["1d", "1w"] });
  assert.ok(html.indexOf('data-tx-range="3m"') !== -1);
  assert.ok(html.indexOf('aria-pressed="true"') !== -1, "the active option is announced, not just coloured");
  assert.ok(html.indexOf('data-tx-range="1d"') === -1, "omitted windows are absent, not disabled");
  assert.ok(html.indexOf('data-tx-range="all"') !== -1);
  assert.match(timeRangeControlHtml("3m", "shares-change-window", {picker:false}), /time-range-control range-strip/);
  assert.doesNotMatch(html, /range-strip/, "other range controls retain the adaptive picker");
});

// ---------------- A deleted account's name survives on the rows that used it ----------------
// deleteAccount() leaves `row.account` alone rather than blanking it: an account is a statement of
// fact about where money moved, and because the link is by name, re-adding one spelled the same
// way re-attaches everything by itself. The catch is that a row can then name an account that is
// not in state.accounts, and a <select> whose value matches none of its options does not render
// empty — the browser falls back to the *first* option, so the row would silently read
// "— No account —" and the next edit would save that over a real fact.
test("the account select keeps an option for a name that no longer exists", () => {
  const prev = state.accounts;
  state.accounts = [{ id: "a1", name: "Commbank", type: "debit" }];
  try {
    const html = transactionAccountOptionsHtml("Credit Card");
    assert.match(html, /value="Credit Card" selected/, "the missing name must still be selectable");
    assert.match(html, /Credit Card \(deleted\)/, "and must say why it is not in the list");
    // The empty option must not be the selected one, or the row reads as unattributed.
    assert.ok(!/<option value="" selected/.test(html), html);
  } finally { state.accounts = prev; }
});

test("a known account selects normally, with no deleted marker", () => {
  const prev = state.accounts;
  state.accounts = [{ id: "a1", name: "Commbank", type: "debit" }, { id: "a2", name: "Amex", type: "credit" }];
  try {
    const html = transactionAccountOptionsHtml("Amex");
    assert.match(html, /value="Amex" selected/);
    assert.ok(!html.includes("(deleted)"), html);
    assert.match(html, /Amex \(card\)/, "a credit card still says so");
  } finally { state.accounts = prev; }
});

test("no account selected leaves the empty option selected", () => {
  const prev = state.accounts;
  state.accounts = [{ id: "a1", name: "Commbank", type: "debit" }];
  try {
    const html = transactionAccountOptionsHtml("");
    assert.match(html, /<option value="" selected/);
    assert.ok(!html.includes("(deleted)"), html);
  } finally { state.accounts = prev; }
});

// ---------------- Picking a budget line out of a long list ----------------
// A year-old budget is forty-odd lines, and both selects that ask "which line is this?" used to
// list every one of them flat and in creation order. These assert the shape that replaced it:
// the Budget tab's own grouping, alphabetical inside each group, with the lines logged against
// most recently repeated at the top. The duplicate-option assertion is the one that matters —
// two options carrying `selected` is a different bug in every browser engine.
function withBudget(lines, transactions, fn){
  const prev = { shared: state.shared, home: state.home, properties: state.properties,
    transactions: state.transactions, categories: state.categories, budgetGroupBy: state.budgetGroupBy };
  state.shared = lines;
  state.home = {};
  state.properties = [];
  state.transactions = transactions || [];
  state.categories = ["Subscriptions", "Groceries", "Car"];
  state.budgetGroupBy = "category";
  try { return fn(); } finally { Object.assign(state, prev); }
}
function line(id, what, category){
  return { id, what, category, classification: "Needs", amount: 10, freq: "Monthly" };
}

test("budget-line options are grouped by the Budget tab's own axis", () => {
  const html = withBudget([line("e1", "Spotify", "Subscriptions"), line("e2", "Apples", "Groceries")],
    [], () => budgetLineOptgroupsHtml(""));
  assert.match(html, /<optgroup label="Subscriptions">/);
  assert.match(html, /<optgroup label="Groceries">/);
  assert.match(html, /value="e1"[^>]*>Spotify/);
});

test("lines sort alphabetically inside their group", () => {
  const html = withBudget([line("e1", "Zoo pass", "Subscriptions"), line("e2", "Apple TV", "Subscriptions")],
    [], () => budgetLineOptgroupsHtml(""));
  assert.ok(html.indexOf("Apple TV") < html.indexOf("Zoo pass"), html);
});

test("exactly one option is marked selected, even when it is listed twice", () => {
  // Nine lines so the list clears the cap that turns the "Recently used" group on, and two of
  // them logged against so that group has something to hold.
  const lines = [];
  for(let i = 0; i < 9; i++) lines.push(line("e" + i, "Line " + i, "Subscriptions"));
  const txns = [
    { id: "t1", date: "2026-09-01", amount: 5, linkedExpenseId: "e3" },
    { id: "t2", date: "2026-09-02", amount: 5, linkedExpenseId: "e4" }
  ];
  const html = withBudget(lines, txns, () => budgetLineOptgroupsHtml("e3"));
  assert.match(html, /<optgroup label="Recently used">/);
  assert.equal(html.split("Recently used").length - 1, 1, "one recents group, not one per category");
  assert.equal((html.match(/ selected>/g) || []).length, 1, "a select may carry exactly one selected option");
  // The line really is listed twice — that is the point of the recents group, not an accident.
  assert.equal((html.match(/value="e3"/g) || []).length, 2, html);
});

test("a short budget gets no Recently used group", () => {
  const html = withBudget([line("e1", "Spotify", "Subscriptions")],
    [{ id: "t1", date: "2026-09-01", amount: 5, linkedExpenseId: "e1" }],
    () => budgetLineOptgroupsHtml(""));
  assert.ok(!html.includes("Recently used"), html);
});

// ---------------- The quick-log sheet's search ----------------
test("the chip filter matches on name, category and type, folding accents", () => {
  const item = { id: "e1", what: "Café mornings", category: "Eating out", classification: "Wants" };
  assert.ok(lineMatchesFilter(item, "cafe"), "accent-folded");
  assert.ok(lineMatchesFilter(item, "MORN"), "case-folded");
  assert.ok(lineMatchesFilter(item, "eating"), "by category");
  assert.ok(lineMatchesFilter(item, "wants"), "by type");
  assert.ok(lineMatchesFilter(item, "   "), "a blank search hides nothing");
  assert.ok(!lineMatchesFilter(item, "petrol"));
});

test("categories are offered alphabetically, whatever order they were created in", () => {
  const prev = state.categories;
  state.categories = ["Utilities", "Car", "eating out"];
  try {
    assert.deepEqual(sortedCategories(), ["Car", "eating out", "Utilities"]);
    assert.deepEqual(state.categories, ["Utilities", "Car", "eating out"], "the stored order is left alone");
  } finally { state.categories = prev; }
});

test("the filter also matches what has been logged against a line before", () => {
  // The line is called "Rideshare & Taxi"; the word in the user's head is "uber". Once an Uber
  // has been logged against it, the line's own history answers for the name it doesn't have.
  const item = { id: "e9", what: "Rideshare & Taxi", category: "Transport", classification: "Wants" };
  const logged = { e9: ["uber trip home", "13cabs"] };
  assert.ok(!lineMatchesFilter(item, "uber"), "nothing in the name or category says uber");
  assert.ok(lineMatchesFilter(item, "uber", logged), "but its history does");
  assert.ok(!lineMatchesFilter(item, "lyft", logged));
});

// ---------------- Pasting an amount ----------------
// <input type="number"> reads back "" for anything that isn't a bare number literal, with no
// badInput flag to check — so a pasted "-$24.99" or a Unicode-minus "−24.99" looks right on
// screen and saves as 0. This parser runs on the clipboard text before it reaches the field.
test("a pasted amount survives currency symbols, spaces, commas and a Unicode minus", () => {
  assert.equal(parseAmountInput("-24.99"), -24.99);
  assert.equal(parseAmountInput("−24.99"), -24.99, "U+2212, what most keyboards and bank apps emit");
  assert.equal(parseAmountInput("-$24.99"), -24.99);
  assert.equal(parseAmountInput("  -24.99 "), -24.99);
  assert.equal(parseAmountInput("$1,299.00"), 1299);
  assert.equal(parseAmountInput("(24.99)"), -24.99, "accounting notation for a credit");
  assert.equal(parseAmountInput("+15"), 15);
  assert.equal(parseAmountInput(".5"), 0.5);
  assert.equal(parseAmountInput("12,50"), 12.5);
  assert.equal(parseAmountInput(",5"), 0.5);
  assert.equal(parseAmountInput("1,250"), 1250);
  assert.equal(parseAmountInput("1.234,56"), 1234.56);
  assert.equal(parseAmountInput("1,234.567"), 1234.567);
  assert.equal(parseAmountInput("(€1.234,56)"), -1234.56);
  assert.equal(parseAmountInput("0,123"), null);
});

test("a pasted amount that is not a number at all returns null, not zero", () => {
  // null and 0 have to stay distinguishable: one means "leave the field alone", the other is a
  // legitimate amount someone typed.
  assert.equal(parseAmountInput("Running shoes"), null);
  assert.equal(parseAmountInput(""), null);
  assert.equal(parseAmountInput("   "), null);
  assert.equal(parseAmountInput("12.3.4"), null);
  assert.equal(parseAmountInput("0"), 0);
});

// ---------------- Logging a refund ----------------
// A refund is an ordinary transaction with a negative amount — every sum downstream reads
// `s + (Number(t.amount) || 0)` rather than clamping. What was missing was a way to *say* so from
// a phone: `inputmode="decimal"` gets the decimal keypad, which on Android and iOS alike has no
// minus key, so the sign has to come from a control rather than the keyboard.
//
// The sheet is normally driven through the DOM, so these stub just enough of document for
// renderQuickLogSheet() to no-op. What they assert is the rule the sheet is built on: the field
// carries the magnitude, the toggle carries the sign, and the two can never disagree.
if(typeof globalThis.document === "undefined"){
  globalThis.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
}

test("the Refund toggle signs the amount, whatever the field holds", () => {
  const prev = state.transactions;
  state.transactions = [];
  try {
    openQuickLog();
    setQuickLogSign(-1);
    const t = submitQuickLog(129.99, "Running shoes", "2026-09-21", "");
    assert.equal(t.amount, -129.99, "a refund is stored negative");
    closeQuickLog();
  } finally { state.transactions = prev; }
});

test("Spend is the default and stays positive", () => {
  const prev = state.transactions;
  state.transactions = [];
  try {
    openQuickLog();
    const t = submitQuickLog(42.5, "", "2026-09-21", "");
    assert.equal(t.amount, 42.5);
    closeQuickLog();
  } finally { state.transactions = prev; }
});

test("a negative typed into the field cannot disagree with the toggle", () => {
  // Belt and braces for the desktop path: app.js rewrites a typed "-45.50" to "45.50" and flips
  // the toggle, but even if a negative reached submitQuickLog directly, the magnitude is what is
  // read — so "Spend" never records a refund and "Refund" never records it twice over.
  const prev = state.transactions;
  state.transactions = [];
  try {
    openQuickLog();
    assert.equal(submitQuickLog(-45.5, "", "2026-09-21", "").amount, 45.5, "Spend means spend");
    setQuickLogSign(-1);
    assert.equal(submitQuickLog(-45.5, "", "2026-09-21", "").amount, -45.5, "and Refund means refund, once");
    closeQuickLog();
  } finally { state.transactions = prev; }
});

// ---------------- Refunding a specific past purchase ----------------
// A refund being a signed transaction against a budget *line* is enough for every total in the
// app to net out correctly, but it doesn't say which purchase came back — useful for its own sake
// when a line has more than one similarly-priced thing on it. quickLogRefundChipsHtml offers the
// line's recent purchases as tap-to-fill chips; picking one is purely a display/traceability link
// (`refundOf`), never required.

test("quickLogRefundChipsHtml lists a line's past purchases, newest first, only in Refund mode", () => {
  const prevShared = state.shared, prevTxns = state.transactions;
  state.shared = [{ id: "e1", what: "Clothes & Shoes", classification: "Wants", amount: 100, freq: "Monthly" }];
  state.transactions = [
    { id: "t1", date: "2026-08-01", amount: 89, linkedExpenseId: "e1" },
    { id: "t2", date: "2026-09-03", amount: 129.99, linkedExpenseId: "e1" }
  ];
  try {
    openQuickLog();
    setQuickLogLink("e1");
    const item = state.shared[0];
    assert.equal(quickLogRefundChipsHtml(item), "", "Spend mode offers nothing to refund");
    setQuickLogSign(-1);
    const html = quickLogRefundChipsHtml(item);
    assert.match(html, /Refunding which purchase/);
    assert.match(html, /data-qlog-refund-of="t2"/);
    assert.match(html, /data-qlog-refund-of="t1"/);
    assert.ok(html.indexOf("t2") < html.indexOf("t1"), "the more recent purchase is listed first");
    closeQuickLog();
  } finally { state.shared = prevShared; state.transactions = prevTxns; }
});

test("quickLogRefundChipsHtml stays empty for a one-off, or a line never logged against", () => {
  const prevShared = state.shared, prevTxns = state.transactions;
  state.shared = [{ id: "e1", what: "Clothes & Shoes", classification: "Wants", amount: 100, freq: "Monthly" }];
  state.transactions = [];
  try {
    openQuickLog();
    setQuickLogSign(-1);
    assert.equal(quickLogRefundChipsHtml(null), "", "no line — no bounded history to guess from");
    setQuickLogLink("e1");
    assert.equal(quickLogRefundChipsHtml(state.shared[0]), "", "line picked, but nothing on it yet");
    closeQuickLog();
  } finally { state.shared = prevShared; state.transactions = prevTxns; }
});

test("submitQuickLog tags a refund with the purchase it was told it undoes", () => {
  const prevShared = state.shared, prevTxns = state.transactions;
  state.shared = [{ id: "e1", what: "Clothes & Shoes", classification: "Wants", amount: 100, freq: "Monthly" }];
  state.transactions = [{ id: "t1", date: "2026-09-03", amount: 129.99, linkedExpenseId: "e1" }];
  try {
    openQuickLog();
    setQuickLogLink("e1");
    setQuickLogSign(-1);
    setQuickLogRefundOf("t1");
    const refund = submitQuickLog(129.99, "", "2026-09-21", "");
    assert.equal(refund.refundOf, "t1");
    assert.match(transactionSummaryText(refund), /refund of 2026-09-03&#39;s \$129\.99/);
    closeQuickLog();
  } finally { state.shared = prevShared; state.transactions = prevTxns; }
});

test("submitQuickLog never tags a plain spend, whatever refundOf was last left holding", () => {
  const prevShared = state.shared, prevTxns = state.transactions;
  state.shared = [{ id: "e1", what: "Clothes & Shoes", classification: "Wants", amount: 100, freq: "Monthly" }];
  state.transactions = [{ id: "t1", date: "2026-09-03", amount: 129.99, linkedExpenseId: "e1" }];
  try {
    openQuickLog();
    setQuickLogLink("e1");
    // setQuickLogSign(1) (Spend, the default) already clears refundOf on its own — this checks the
    // rule is also enforced at the point it actually matters, rather than trusted to have run.
    const spend = submitQuickLog(50, "", "2026-09-21", "");
    assert.equal(spend.refundOf, undefined);
    closeQuickLog();
  } finally { state.shared = prevShared; state.transactions = prevTxns; }
});

// MO-6: only an explicit "No, everyday" may stamp tripNo. A purchase logged on a trip's
// days with a line picked (the question is never shown) or with the question ignored must
// surface in the trip's "purchases to confirm" list, not be silently filed away as "not the
// trip". The No tap is simulated by setting quickLog.tripNo to the trip's id, exactly what
// the trip question's No button records in cashflowwiring.js.
test("submitQuickLog leaves an unanswered trip purchase unfiled, and files an explicit No", () => {
  const prevShared = state.shared, prevTxns = state.transactions, prevTrips = state.trips;
  state.shared = [
    { id: "groc", what: "Groceries", classification: "Needs", amount: 260, freq: "Weekly" },
    { id: "hol", what: "Holidays", classification: "Wants", amount: 5000, freq: "Yearly" }
  ];
  state.trips = [{ id: "t1", name: "Test trip", from: "2026-12-05", to: "2026-12-11", lineId: "hol", budget: 1000 }];
  state.transactions = [];
  try {
    openQuickLog();
    setQuickLogLink("groc");
    const t = submitQuickLog(50, "Cafe lunch", "2026-12-08", "");
    assert.equal(t.tripNo, undefined, "no answer given — nothing stamped");
    assert.equal(t.trip, undefined);
    assert.equal(tripPending(state.trips[0], state.transactions, state.shared, []).length, 1, "it waits in the trip's to-confirm list");
    closeQuickLog();
    openQuickLog();
    setQuickLogLink("groc");
    quickLog.tripNo = "t1";
    const t2 = submitQuickLog(50, "Cafe lunch", "2026-12-08", "");
    assert.equal(t2.tripNo, "t1", "an explicit No is remembered");
    assert.equal(tripPending(state.trips[0], state.transactions, state.shared, []).length, 1, "only the unanswered one is still waiting");
    closeQuickLog();
  } finally { state.shared = prevShared; state.transactions = prevTxns; state.trips = prevTrips; }
});

test("setQuickLogRefundOf toggles off on a second tap of the same chip", () => {
  openQuickLog();
  setQuickLogSign(-1);
  setQuickLogRefundOf("t1");
  assert.equal(quickLog.refundOf, "t1");
  setQuickLogRefundOf("t1");
  assert.equal(quickLog.refundOf, null, "a second tap of the same chip undoes the link");
  closeQuickLog();
});

test("transactionSummaryText says nothing extra when refundOf points at nothing (deleted, or never set)", () => {
  assert.doesNotMatch(transactionSummaryText({ date: "2026-09-21", amount: -50 }), /refund of/);
  const prevTxns = state.transactions;
  state.transactions = [];
  try {
    assert.doesNotMatch(
      transactionSummaryText({ date: "2026-09-21", amount: -50, refundOf: "gone" }),
      /refund of/,
      "a dangling refundOf (its target deleted) fails quietly rather than showing a broken label"
    );
  } finally { state.transactions = prevTxns; }
});

// v3.16.1 / v3.17.0 — the claim-date fields and the loan's borrowing-costs note.
import { borrowingNoteText } from "../src/components/properties.js";

test("a deductible row renders its claim-from/until fields", function(){
  var html = modernPlainRowHtml({ id: "r1", what: "Rent", amount: 720, freq: "Weekly", deductible: true, deductiblePct: 6.4, deductibleUntil: "2025-09-30" }, 0, "shared", {}, {});
  assert.match(html, /class="field-control fbox-control(?: has-pre)?(?: has-suf)? f-deductfrom"/);
  assert.match(html, /class="field-control fbox-control(?: has-pre)?(?: has-suf)? f-deductuntil"[^>]*value="2025-09-30"/);
});

test("the borrowing-costs note says what's deductible, or what's missing", function(){
  assert.match(borrowingNoteText({ borrowingCosts: 0 }), /five years/);
  assert.match(borrowingNoteText({ borrowingCosts: 9800, settlementDate: "" }), /settlement date/);
  assert.match(borrowingNoteText({ borrowingCosts: 9800, settlementDate: "2024-11-15" }), /of \$9,800\.00 — spread to FY29\/30\./);
  assert.match(borrowingNoteText({ borrowingCosts: 80, settlementDate: "2024-11-15" }), /all in the year paid/);
});

// v3.21.0 — purchase lots.
import { lotsSectionHtml, lotsNoteText } from "../src/components/assets.js";

test("the purchase lots section renders its rows and a used lot can't be deleted", function(){
  var item = { quantity: 100, lots: [{ id: "a", date: "2023-02-10", units: 100, price: 1.5, brokerage: 3, soldUnits: 40 }] };
  var html = lotsSectionHtml(item, 0);
  assert.match(html, /class="lot-date field-control field-compact"[^>]*value="2023-02-10"/);
  assert.match(html, /data-lot-del="0:0"[^>]*disabled/);
  assert.match(html, /40 of 100 sold/);
  assert.match(lotsNoteText(item), /60 unsold units across 1 lot — the holding shows 100/);
  assert.match(lotsSectionHtml({ lots: [] }, 0), /\+ Add lot/);
});

// v3.22.0 — annual tax statements.
import { statementsSectionHtml } from "../src/components/assets.js";

test("the annual tax statements section renders each statement's labelled fields", function(){
  var html = statementsSectionHtml({ taxStatements: [{ fy: 2025, m20: 205.30, o20: 30.80, units: 210 }] }, 3);
  assert.match(html, /20M Other net foreign income/);
  assert.match(html, /<input(?=[^>]*data-stmt-key="m20")(?=[^>]*value="205.3")[^>]*>/);
  assert.match(html, /data-stmt-del="3:0"/);
  assert.match(statementsSectionHtml({ taxStatements: [] }, 0), /\+ Add statement/);
});

// v3.26.0 — the tax return worksheet.
import { taxYearHtml, worksheetText, evidenceItems, setTaxYearSelected } from "../src/components/taxyear.js";
import { personYear } from "../src/calc/taxyear.js";

test("the worksheet renders a card per person with its refund and document rows", function(){
  var keep = { income: state.income, taxYears: state.taxYears, properties: state.properties, assets: state.assets };
  try {
    state.income = [{ what: "Pay", person: "Sam", incomeType: "Gross", amount: 100000, freq: "Yearly", superMode: "On top", sacrificeMode: "none" }];
    state.properties = []; state.assets = []; state.taxYears = {};
    setTaxYearSelected(2025);
    personYear(2025, "Sam", true).incomeStatements = [{ payer: "Acme", gross: 100000, allowances: 0, withheld: 24000 }];
    var html = taxYearHtml();
    assert.match(html, /data-ty-card="Sam"/);
    assert.match(html, /Estimated (refund|to pay)/);
    assert.match(html, /data-ty-kind="is"[^>]*data-ty-key="payer"[^>]*value="Acme"/);
    assert.match(worksheetText("Sam"), /Acme — tax withheld: \$24,000\.00/);
    assert.ok(evidenceItems(2025).some(function(i){ return /income statement — Acme/.test(i.text); }));
  } finally { Object.assign(state, keep); }
});

// v3.28.0 — moving a loan cost out of Acquisition costs.
import { looksLikeLoanCost, moveAcquisitionCostToLoan } from "../src/components/properties.js";

test("loan-cost names are picked out, purchase costs aren't", function(){
  ["LMI", "Lenders mortgage insurance", "Mortgage registration", "Loan establishment fee", "Valuation fee", "Mortgage broker"].forEach(function(n){
    assert.equal(looksLikeLoanCost(n), true, n);
  });
  ["Stamp duty", "Conveyancing", "Transfer registration", "Buyer's agent", "Building inspection"].forEach(function(n){
    assert.equal(looksLikeLoanCost(n), false, n);
  });
});

test("moving a cost puts it on the loan, dates the loan, and undoes cleanly", function(){
  var costRecord = { type:"acquisition", id:"lmi" };
  var p = { kind: "IP", purchaseDate: "2024-11-15", acquisitionCosts: [{ what: "Stamp duty", amount: 18400 }, { id:"lmi", what: "LMI", amount: 9450 }],
    loans: [{ id:"loan", what: "Home loan", borrowingCosts: 350, settlementDate: "" }],
    purchaseBills: [{id:"fee", costRecord}] };
  var m = moveAcquisitionCostToLoan(p, 1);
  assert.deepEqual(p.acquisitionCosts.map(function(c){ return c.what; }), ["Stamp duty"]);
  assert.equal(p.loans[0].borrowingCosts, 9800);
  assert.equal(p.loans[0].settlementDate, "2024-11-15");
  assert.deepEqual(p.purchaseBills[0].costRecord, {type:"loan", id:"loan", includedAmount:9450});
  m.undo();
  assert.equal(p.acquisitionCosts.length, 2);
  assert.equal(p.loans[0].borrowingCosts, 350);
  assert.equal(p.loans[0].settlementDate, "");
  assert.deepEqual(p.purchaseBills[0].costRecord, costRecord);
});

// v3.31.0 — the worksheet's print copy.
import { taxYearPrintHtml } from "../src/components/taxyear.js";

test("the print copy is plain tables, a page per person, with the checklist", function(){
  var keep = { income: state.income, taxYears: state.taxYears, properties: state.properties, assets: state.assets };
  try {
    state.income = [{ what: "Pay", person: "Sam", incomeType: "Gross", amount: 100000, freq: "Yearly", superMode: "On top", sacrificeMode: "none" }];
    state.properties = []; state.assets = []; state.taxYears = {};
    setTaxYearSelected(2025);
    personYear(2025, "Sam", true).incomeStatements = [{ payer: "Acme", gross: 100000, allowances: 0, withheld: 24000 }];
    var html = taxYearPrintHtml();
    assert.match(html, /<section class="pr-page"><h2>Sam — FY25\/26 tax return worksheet<\/h2>/);
    assert.match(html, /Acme — tax withheld<\/td><td class="pr-num">\$24,000\.00/);
    assert.match(html, /☐ Sam: income statement — Acme/);
    assert.doesNotMatch(html, /<input/);
  } finally { Object.assign(state, keep); }
});

test("projection milestones: round amounts, loans gone, and who overtakes whom", async function(){
  const { projectionMilestonesHtml } = await import("../src/components/projections.js");
  const pts = (ys, debt) => ys.map((y, x) => ({ x, y, debt: debt[x] }));
  const html = projectionMilestonesHtml([
    { label: "Renting", colorClass: "series-color-0", points: pts([300000, 600000, 900000, 1200000], [0, 0, 0, 0]) },
    { label: "Buy", colorClass: "series-color-1", points: pts([250000, 550000, 1000000, 1600000], [500000, 300000, 0, 0]) }
  ], true);
  assert.match(html, /Milestones/);
  assert.match(html, /\$500k<\/span><span>\$1M<\/span><span>\$1\.5M/);
  assert.match(html, /Buy<\/span><span>yr 1<\/span><span>yr 2<\/span><span>yr 3<\/span><span>yr 2<\/span>/);
  assert.match(html, /<i>none<\/i>/);
  assert.match(html, /<b>Buy<\/b> overtakes Renting in year 2/);
  assert.equal(projectionMilestonesHtml([], true), "");
});

test("benchmarks: how you compare, with and without an age", async function(){
  const { householdCompareHtml } = await import("../src/components/benchmarks.js");
  const html = householdCompareHtml({
    people: [{ name: "Alex", age: 37, super: 140000, hasSuper: true }, { name: "Sam", age: null, super: 50000, hasSuper: true }],
    oldestAge: 37, netWorth: 600000, totalSuper: 190000, couple: true, savingsRate: 0.2,
    housing: { share: 0.25, ref: 0.199, tenure: "renters" }, scenario: "Renting"
  });
  assert.match(html, /Alex's super <small>age 37/);
  assert.match(html, /2\.1× the median for ages 35–39/);
  assert.match(html, /Add Sam's date of birth/);
  assert.match(html, /\$730,000 ASFA says a couple/);
  assert.match(html, /the average household led by someone 35–39/);
  assert.match(html, /Australian households saved 6\.5%/);
  assert.match(html, /Australian renters spent 19\.9%/);
  assert.match(householdCompareHtml({ people: [], oldestAge: null, netWorth: 0, totalSuper: 0, couple: false, savingsRate: null, housing: null }), /Add income, super/);
});

test("benchmarks: investments against an index, prices missing then present", async function(){
  const { investmentsHtml } = await import("../src/components/benchmarks.js");
  const base = { symbol: "IOZ", today: "2026-10-18", flows: [{ date: "2024-01-02", amount: -10000 }], value: 12000, invested: 10000, withdrawn: 0,
    included: ["VAS"], excluded: ["Old"], firstDate: "2024-01-02", myRate: 0.068, fixedRate: 0.07, fixedValue: 12100, dates: ["2024-01-02"], prices: {} };
  const missing = investmentsHtml(Object.assign({}, base, { index: { missing: ["2024-01-02", "today"] }, indexRate: null }));
  assert.match(missing, /IOZ prices — 2 of 2 still needed/);
  assert.match(missing, /data-bm-price="2024-01-02"/);
  assert.match(missing, /Not included \(no purchase lots\): Old/);
  const done = investmentsHtml(Object.assign({}, base, { index: { value: 12600, units: 300 }, indexRate: 0.09, prices: { "2024-01-02": 33.3, now: 42 } }));
  assert.match(done, /Same money in IOZ/);
  assert.match(done, /\$600 behind IOZ<\/b>/);
  assert.match(investmentsHtml(Object.assign({}, base, { flows: [] })), /Add purchase lots/);
});

test("benchmarks: targets with progress, statuses and the add form", async function(){
  const { targetsHtml } = await import("../src/components/benchmarks.js");
  const html = targetsHtml({ scenario: "Renting", categories: ["Dining", "Groceries"], goals: [
    { goal: { kind: "savingsRate", target: 0.25 }, progress: { current: 0.2, target: 0.25, pct: 0.8, status: "behind" } },
    { goal: { kind: "netWorth", target: 1000000, by: "2030-06-30" }, progress: { current: 500000, target: 1000000, pct: 0.5, status: "on-track", projected: 1100000 } },
    { goal: { kind: "categorySpend", category: "Dining", target: 800 }, progress: { current: 900, target: 800, pct: 1.125, status: "over", pace: 400 } }
  ]});
  assert.match(html, /Savings rate<\/span><span class="goal-status ">Not yet/);
  assert.match(html, /value="25" aria-label="Target %"/);
  assert.match(html, /Renting projects \$1,100,000 by then/);
  assert.match(html, /Dining <small>per month<\/small>/);
  assert.match(html, /goal-status bad">Over/);
  assert.match(html, /<option value="Groceries">Groceries<\/option>/);
  assert.match(targetsHtml({ scenario: "R", categories: [], goals: [] }), /Set targets of your own/);
});

test("benchmarks: property against its suburb", async function(){
  const { propertyMarketHtml } = await import("../src/components/benchmarks.js");
  const html = propertyMarketHtml({ properties: [{ id: "p1", name: "1 Example St", kind: "IP", value: 630000, purchaseDate: "2025-03-01", hasPurchase: true,
    mine: { growthPa: 0.08, yield: 0.041, rentWeekly: 500 }, market: { suburb: "Springfield QLD", growthPa: 6.5, rentWeekly: 550 },
    cmp: { growth: { mine: 0.08, market: 0.065, diff: 0.015 }, rent: { mine: 500, market: 550, ratio: 500 / 550 } } }] });
  assert.match(html, /1 Example St/);
  assert.match(html, /value="Springfield QLD"/);
  assert.match(html, /ahead of the suburb by 1\.5% a year/);
  assert.match(html, /9\.1% below the median rent/);
  assert.match(html, /data-pm-field="yield" value=""/);
  assert.match(propertyMarketHtml({ properties: [] }), /Add a property/);
});

test("distributions received: rows, note and add button", async function(){
  const { payoutsSectionHtml, payoutsNoteText } = await import("../src/components/assets.js");
  const item = { what: "VAS", payouts: [{ date: "2026-01-15", cash: 120.5, credit: 51.64 }] };
  const html = payoutsSectionHtml(item, 3);
  assert.match(html, /Distributions received \(1\)/);
  assert.match(html, /class="po-cash field-control field-compact" data-payout-index="0" value="120.5"/);
  assert.match(html, /data-payout-del="3:0"/);
  assert.match(payoutsNoteText(item), /1 payment: \$120\.50 cash \+ \$51\.64 franking credits/);
  assert.match(payoutsSectionHtml({ payouts: [] }, 0), /Log each dividend/);
});

test("if you sold: inputs, the sums and each owner's share", async function(){
  const { saleWhatIfHtml } = await import("../src/components/properties.js");
  const html = saleWhatIfHtml({ id: "p1" }, { growthPct: 5, inputs: { date: "2027-06-30", price: "", agentPct: 2.5, otherCosts: 2500 },
    result: { salePrice: 700000, sellingCosts: 20000, loanPayout: 400000, cashBeforeTax: 280000, paid: 457000, capitalWorksReduction: 12000,
      gain: 235000, discount: true, fy: 2026, cashAfterTax: 240000,
      owners: [{ name: "Alex", share: 0.7, gain: 164500, assessable: 82250, tax: 30000, loss: 0, cash: 166000 }, { name: "Sam", share: 0.3, gain: 70500, assessable: 35250, tax: 10000, loss: 0, cash: 74000 }] } });
  assert.match(html, /data-sale-field="price" value="" placeholder="700000"/);
  assert.match(html, /today's value grown at 5% a year/);
  assert.match(html, /Less capital works claimed<\/span><b>−\$12,000/);
  assert.match(html, /Alex <small>70%/);
  assert.match(html, /Taxable, after the 50% discount<\/span><b>\$82,250/);
  assert.match(html, /Total cash after tax<\/span><b>\$240,000/);
  assert.match(html, /Taxed in FY26\/27/);
});

test("Returns offers Print; Documents offers Import a year and the checklist", async function(){
  const { taxYearHtml, taxDocumentsHtml, setTaxYearSelected } = await import("../src/components/taxyear.js");
  var keep = { income: state.income, taxYears: state.taxYears, properties: state.properties, assets: state.assets };
  try {
    state.income = [{ what: "Pay", person: "Sam", incomeType: "Gross", amount: 100000, freq: "Yearly", superMode: "On top", sacrificeMode: "none" }];
    state.properties = []; state.assets = []; state.taxYears = {};
    setTaxYearSelected(2025);
    var ret = taxYearHtml(), docs = taxDocumentsHtml();
    assert.match(ret, /data-ty-print[^>]*>Print \/ save as PDF/);
    assert.doesNotMatch(ret, /data-ty-import/);
    assert.match(docs, /data-ty-import[^>]*>Import a year<\/button>/);
    assert.match(docs, /class="ty-yearnote" id="taxDocsYearSelect"><b>FY25\/26<\/b>/);
    assert.match(docs, /To keep for FY25\/26 <span class="ty-docs-count">0 of 0<\/span>/);
  } finally { Object.assign(state, keep); (await import("../src/calc/ledger.js")).setPeriod(null, ""); }
});

test("loan strategy: four cards with results, and the IP note", async function(){
  const { loanStrategyHtml } = await import("../src/components/properties.js");
  const html = loanStrategyHtml({ id: "p1", kind: "IP", loans: [{ id: "l1", what: "Home loan", balance: 400000, rate: 6.2, termYears: 25, repaymentType: "PI", offsetBalance: 0,
    strategy: { extra: 300, offsetAdd: 20000, newRate: 6.7 } }] });
  assert.match(html, /a month · paid off in 25y 0m/);
  assert.match(html, /sooner<\/b>, <b>\$[\d,]+<\/b> less interest/);
  assert.match(html, /<b>\$1,240<\/b> a year less interest/);
  assert.match(html, /Repayments up <b>\$1\d\d<\/b> a month/);
  assert.match(html, /data-go="assets\/Offsets"[^>]+data-mortgage-loan="l1">Compare a lender offer/);
  assert.match(html, /Offset keeps the options/);
  // #455: spare cash four ways — an amount given, no savings rate entered (said, not guessed), the tax shown to change.
  const spare = loanStrategyHtml({ id: "p1", kind: "IP", loans: [{ what: "Home loan", balance: 400000, rate: 6, termYears: 25, repaymentType: "PI", offsetBalance: 0, strategy: { spare: 30000, taxPct: 37, horizon: 10 } }] });
  assert.match(spare, /Spare cash, four ways/);
  assert.match(spare, /<b>Keep it as cash<\/b>[\s\S]*<b>In the offset<\/b>[\s\S]*<b>Pay it off the loan<\/b>/);
  assert.doesNotMatch(spare, /<b>A savings account<\/b>/);
  assert.match(spare, /Missing: A savings rate, to compare a savings account\./);
  assert.match(spare, /data-strategy-field="taxPct" data-strategy-loan="0" inputmode="decimal" value="37"|value="37"[^>]*data-strategy-field="taxPct"/);
  assert.match(spare, /class="ls-sc is-best"/);
  assert.doesNotMatch(spare, /NaN|undefined/);
  assert.match(loanStrategyHtml({ id: "p", kind: "IP", loans: [] }), /Add a loan with a balance/);
});

test("super top-up: the room as a placeholder, and the sums", async function(){
  const { topUpHtml } = await import("../src/components/income.js");
  const keep = state.tax;
  try {
    state.tax = Object.assign({}, keep || {}, { settings: { Sam: { topUpAmount: 0 } } });
    const html = topUpHtml("Sam", { capAvailable: 30000, totalConcessional: 18000, taxable: 150000, div293Income: 168000, fy: 2026 });
    assert.match(html, /data-money class="tax-topup-amt[^>]*placeholder="12,000"/, "a money field, with thousands separators");
    assert.match(html, /back at tax time · \$10,200 into super · costs you/, "12,000 less 15% contributions tax");
    assert.match(html, /class="tax-topup-how help"/, "how it works sits behind the ⓘ");
    assert.match(topUpHtml("Sam", { capAvailable: 30000, totalConcessional: 30000, taxable: 1, fy: 2026 }), /class="tax-topup" hidden/);
  } finally { state.tax = keep; }
});

test("People tab: a card per person with their details and where they're used", async function(){
  const { peopleHtml } = await import("../src/components/people.js");
  var keep = { income: state.income, tax: state.tax, properties: state.properties, assets: state.assets };
  try {
    state.income = [{ what: "Pay", person: "Sam", incomeType: "Gross", amount: 80000, freq: "Yearly" }];
    state.tax = Object.assign({}, state.tax, { settings: { Sam: { dateOfBirth: "1990-06-02", helpBalance: 1200, concessionalCap: 30000, carryForward: 0, wfhHours: { 2025: 410 } } } });
    state.properties = [{ id: "x", what: "2 Sample Rd", ownership: { Sam: 100 } }]; state.assets = [];
    var html = peopleHtml("2026-10-18");
    assert.match(html, /data-pp-card="Sam"/);
    assert.match(html, /class="pp-age">36</);
    assert.match(html, /1 income row · 100% of 2 Sample Rd/);
    assert.match(html, /class="[^"]*\bpp-help\b[^"]*"[^>]*value="1,200"/);
    assert.match(html, /data-money class="pp-in [^"]*pp-cap[^>]*value="30,000"/, "a money field");
    assert.match(html, /class="btn btn-sm btn-danger pp-remove" data-pp-remove="Sam">Remove from tax<span class="visually-hidden">: Sam<\/span><\/button>/, "said in words, not a lone ✕ — its name starts with what it shows");
    assert.match(html, /data-fy="2025"[^>]*value="410"/);
    assert.match(html, /data-pp-remove="Sam"/);
    state.income = [];
    assert.match(peopleHtml("2026-10-18"), /Nobody yet/);
  } finally { Object.assign(state, keep); }
});

test("rows: a property cost picks its return line; a budget line can be claimed against a property", async function(){
  const lt = await import("../src/lib/ledger-table.js");
  const { RENT_EXPENSE_LINES, rentLineFor } = await import("../src/calc/taxyear.js");
  const { claimedHereHtml } = await import("../src/components/properties.js");
  lt.setRentLinesProvider(function(){ return { lines: RENT_EXPENSE_LINES, lineFor: rentLineFor }; });
  lt.setDeductionPeopleProvider(function(){ return ["Alex", "Sam"]; });
  lt.setDeductionPropertiesProvider(function(){ return [{ id: "r1", what: "9 Sample Ave" }]; });
  try {
    var prop = lt.modernPlainRowHtml({ what: "Pest inspection", amount: 240, freq: "Yearly" }, 0, "propexp:r1", {}, { showClass: true });
    assert.match(prop, /Rental schedule line<\/label><select[^>]*class="field-control fbox-control(?: has-pre)?(?: has-suf)? f-rentline"[^>]*>[\s\S]*<option value="pestControl" selected>Pest control/);
    assert.doesNotMatch(prop, /f-deductible/, "no second, personal claim on a property's own cost");
    var line = lt.modernPlainRowHtml({ what: "Landlord insurance", amount: 900, freq: "Yearly", deductible: true, claimProperty: "r1" }, 0, "shared", {}, { showClass: true });
    assert.match(line, /<optgroup label="Investment property"><option value="property:r1" selected>9 Sample Ave<\/option>/);
    assert.match(line, /class="m-edit-field f-deduct-extra f-claim-prop"><div class="field field-box"><div class="fbox"><label[^>]*>Rental schedule line/);
    assert.match(line, /class="m-edit-field f-deduct-extra f-claim-person" hidden><div class="field field-box"><div class="fbox"><label[^>]*>Return label/);
    var gone = lt.modernPlainRowHtml({ what: "Old", amount: 1, freq: "Yearly", deductible: true, claimProperty: "zz" }, 0, "shared", {}, {});
    assert.match(gone, /value="property:zz" selected>\(deleted property\)/);
    var note = claimedHereHtml({ id: "r1" }, [{ what: "Landlord insurance", amount: 900, freq: "Yearly", deductible: true, claimProperty: "r1" }]);
    assert.match(note, /Also claimed here from your budget: <b>Landlord insurance<\/b> \$900\/yr/);
    assert.equal(claimedHereHtml({ id: "r2" }, []), "");
  } finally {
    lt.setRentLinesProvider(null); lt.setDeductionPeopleProvider(null); lt.setDeductionPropertiesProvider(null);
  }
});

test("Received: a row per target with its bar and status; the sheet offers every target", async function(){
  const { receivedPanelHtml, openReceivedSheet, receivedSheetHtml, toggleReceivedRow, closeReceivedSheet } = await import("../src/components/received.js");
  var keep = { income: state.income, properties: state.properties, assets: state.assets, incomeLog: state.incomeLog };
  try {
    state.income = [{ id: "i1", what: "Tutoring", incomeType: "Net", amount: 400, freq: "Monthly" }];
    state.properties = []; state.assets = [];
    state.incomeLog = [{ id: "in1", date: "2026-10-03", amount: 300, what: "Week 1-3", target: "income:i1" }];
    var html = receivedPanelHtml("2026-10");
    assert.match(html, /data-rcv-key="income:i1"/);
    assert.match(html, /<b>\$300<\/b> of \$400/);
    assert.match(html, /style="width:75\.0%"/);
    assert.match(html, /−\$100 short/);
    toggleReceivedRow("income:i1");
    assert.match(receivedPanelHtml("2026-10"), /3 Oct 2026 · Week 1-3<\/span><b>\$300\.00<\/b>/);
    toggleReceivedRow("income:i1");
    openReceivedSheet("income:i1");
    var sheet = receivedSheetHtml();
    assert.match(sheet, /data-rcv-chip="income:i1" aria-pressed="true">Tutoring/);
    assert.match(sheet, /placeholder="400\.00"/);
    // Item 276: the sheet offers the expected amount, filled in — not just a placeholder.
    assert.match(sheet, /value="400\.00"/);
    assert.match(sheet, /Expected \$400\.00 — the line&#39;s usual monthly amount/);
    closeReceivedSheet();
    state.income = [{ id: "g1", what: "Pay", person: "Alex", incomeType: "Gross", amount: 96000, freq: "Yearly" },
      { syntheticNetFor: "Alex", computed: true, what: "Alex — Net income", incomeType: "Net", amount: 6000, freq: "Monthly" },
      { syntheticOneOffFor: "b1", what: "Bonus — after tax", incomeType: "Net", amount: 3000, freq: "Yearly" }];
    openReceivedSheet("net:Alex");
    sheet = receivedSheetHtml();
    assert.match(sheet, /value="6000\.00"/);
    assert.match(sheet, /Expected \$6,000\.00 — the plan&#39;s take-home for the month/);
    openReceivedSheet("oneoff:b1");
    sheet = receivedSheetHtml();
    assert.match(sheet, /value="" placeholder="0\.00"/);
    assert.match(sheet, /No usual amount for this one — it varies, so type what arrived/);
    closeReceivedSheet();
    state.income = [];
    assert.match(receivedPanelHtml("2026-10"), /Add an income row/);
    // MO-15: a holding with payouts but no per-unit estimate reads what arrived, with no
    // bar and no verdict — not "$221 of $0" with a full bar and "as planned".
    state.assets = [{ what: "VAS", category: "Shares", quantity: 100, payouts: [{ id: "p1", date: "2026-09-30", cash: 221, credit: 66.3 }] }];
    var vas = receivedPanelHtml("2026-10");
    assert.match(vas, /<b>\$221<\/b> received/);
    assert.match(vas, /width:0\.0%/);
    assert.match(vas, /no estimate set/);
    assert.doesNotMatch(vas, /as planned/);
    // MO-14: the sheet asks for the franking credit on a payout target, offering the last one.
    openReceivedSheet("payout:0");
    var sheet2 = receivedSheetHtml();
    assert.match(sheet2, /id="rcvCredit"/);
    assert.match(sheet2, /66\.30/);
    closeReceivedSheet();
  } finally { Object.assign(state, keep); }
});

test("worksheet: statements link to an income row and are checked; deductions listed line by line", async function(){
  const { taxYearHtml, setTaxYearSelected } = await import("../src/components/taxyear.js");
  const { setDeductibleItemsProvider } = await import("../src/calc/tax.js");
  var keep = { income: state.income, taxYears: state.taxYears, properties: state.properties, assets: state.assets };
  try {
    state.income = [{ id: "p1", what: "Pay", person: "Sam", incomeType: "Gross", amount: 80000, freq: "Yearly", superMode: "On top" }];
    state.properties = []; state.assets = [];
    state.taxYears = { 2025: { people: { Sam: { incomeStatements: [{ payer: "Employer A", incomeId: "p1", gross: 78000, withheld: 15000 }], interest: [], deductions: [] } } } };
    setDeductibleItemsProvider(function(){ return [{ id: "d1", what: "Union fees", amount: 520, freq: "Yearly", deductible: true, deductiblePerson: "Sam" }]; });
    setTaxYearSelected(2025);
    var html = taxYearHtml();
    assert.match(html, /data-ty-key="incomeId"[^>]*>[\s\S]*?<option value="p1" selected>Pay<\/option>/);
    assert.match(html, /Employer A: the plan expected <b>\$80,000<\/b> from Pay — statement is \$2,000 lower/);
    assert.match(html, /data-ty-uselines="Sam" checked/);
    assert.match(html, /data-ty-line="d1" data-ty-person="Sam" checked>.*Union fees <small>D5<\/small><\/span><b>\$520\.00<\/b>/);
    state.taxYears = {};
    assert.match(taxYearHtml(), /data-ty-fill="Sam"/);
  } finally { setDeductibleItemsProvider(null); Object.assign(state, keep); }
});

test("Close the year and Checks render", async function(){
  const { closeYearHtml } = await import("../src/components/taxyear.js");
  const { healthHtml, healthSummaryText } = await import("../src/components/health.js");
  var keep = { properties: state.properties, taxYears: state.taxYears, transactions: state.transactions };
  try {
    state.properties = [{ id: "r1", what: "9 Sample Ave", kind: "IP", income: [{ what: "Rent", amount: 500, freq: "Weekly" }], expenses: [], loans: [] }];
    state.taxYears = { 2024: { people: {}, evidence: {}, lodged: {}, properties: { r1: { lines: { rent: 27300 } } } } };
    state.transactions = [];
    var html = closeYearHtml(2024, "2026-10-18");
    assert.match(html, /Close FY24\/25 — the plan against what happened/);
    assert.match(html, /data-cy-rent="r1" data-cy-key="rent" checked>.*Rental income<\/span><span class="cy-num">\$26,000<\/span><span class="cy-num">\$27,300<\/span><span class="cy-diff up">\+\$1,300/);
    assert.match(html, /data-cy-apply="2024"/);
    assert.equal(closeYearHtml(2026, "2026-10-18"), "", "not for a year that isn't over");
    var checks = [{ id: "x", severity: "bad", title: "One line claimed by nobody", detail: "“Laptop”", where: { page: "expenses", sub: "budget" } }, { id: "y", severity: "info", title: "Tip", detail: "d", where: {} }];
    var h = healthHtml(checks);
    assert.match(h, /class="hc-item hc-bad" data-hc-id="x"/);
    assert.match(h, /data-hc-page="expenses" data-hc-sub="budget">Open the budget/);
    assert.equal(healthSummaryText(checks), "1 to fix · 1 to look at");
    assert.match(healthHtml([]), /every check passes/);
    // #453: a check says how sure it is, and where to go (a plan opens on Plan → Scenarios).
    var sure = healthHtml([{ id: "int-plan-buy:b1", severity: "info", confidence: "certain", title: "The plan <x> and 3 Example Ave differ", detail: "d", where: { page: "plan", sub: "scenarios", label: "Open the plan" } },
      { id: "int-twin-cash", severity: "warn", confidence: "possible", title: "t", detail: "d", where: { page: "assets" } }]);
    assert.match(sure, /The plan &lt;x&gt; and 3 Example Ave differ <span class="hc-conf hc-conf-certain">Certain<\/span>/);
    assert.match(sure, /<span class="hc-conf hc-conf-possible">Worth a look<\/span>/);
    assert.match(sure, /data-hc-page="plan" data-hc-sub="scenarios">Open the plan<\/button>/);
  } finally { Object.assign(state, keep); }
});

test("tax card: the payslip check asks, then answers", async function(){
  const { withholdingCheckHtml, withholdingCheckText } = await import("../src/components/income.js");
  const { currentTaxFy } = await import("../src/calc/tax.js");
  var keep = { income: state.income, tax: state.tax, properties: state.properties, assets: state.assets, taxYears: state.taxYears };
  try {
    state.income = [{ id: "a", what: "Pay", person: "Sam", incomeType: "Gross", amount: 90000, freq: "Yearly", superMode: "On top" }];
    state.properties = []; state.assets = []; state.taxYears = {};
    state.tax = Object.assign({}, state.tax, { settings: { Sam: {} } });
    assert.match(withholdingCheckHtml("Sam"), /class="[^"\n]*\btax-ytd-asof\b[^"\n]*"/);
    assert.match(withholdingCheckText("Sam"), /Type the year-to-date figures/);
    var fy = currentTaxFy();
    state.tax.settings.Sam.ytd = { asOf: fy + "-12-31", gross: 45000, withheld: 12000 };
    assert.match(withholdingCheckText("Sam"), /withheld against <b>\$[\d,]+<\/b> of tax — heading for a <b class="up">\$[\d,]+ refund<\/b>/);
    state.tax.settings.Sam.ytd = { asOf: (fy - 1) + "-12-31", gross: 45000, withheld: 12000 };
    assert.match(withholdingCheckText("Sam"), /from outside FY/);
  } finally { Object.assign(state, keep); }
});

test("Before 30 June lists each person's moves, or says there are none", async function(){
  const { juneMovesHtml } = await import("../src/components/junemoves.js");
  var keep = { income: state.income, assets: state.assets, properties: state.properties, taxYears: state.taxYears, tax: state.tax };
  try {
    state.income = [{ id: "p", what: "Pay", person: "Sam", incomeType: "Gross", amount: 120000, freq: "Yearly", superMode: "On top" }];
    state.assets = []; state.properties = []; state.taxYears = {};
    state.tax = Object.assign({}, state.tax, { sgRate: 12, settings: { Sam: { concessionalCap: 30000, carryForward: 0 } } });
    var html = juneMovesHtml("2027-05-20");
    assert.match(html, /<b>41 days<\/b> until FY26\/27 ends/);
    assert.match(html, /class="jm-move jm-super"><div class="jm-head"><b>Super: \$15,600 of cap room left<\/b><span class="jm-saves">about \$[\d,]+ less tax/);
    state.tax.settings.Sam.concessionalCap = 14400;
    assert.match(juneMovesHtml("2027-05-20"), /Nothing worth doing this year/);
  } finally { Object.assign(state, keep); }
});

test("Projections: Plan / Actuals control explains itself either way", async function(){
  const { projSourceHtml } = await import("../src/components/projections.js");
  var off = projSourceHtml({ available: false, months: 2 }, "actuals");
  assert.match(off, /data-proj-source="plan" aria-pressed="true"/);
  assert.match(off, /data-proj-source="actuals" aria-pressed="false" disabled/);
  assert.match(off, /Actuals need 3 months of income received and spending logged — 2 so far/);
  var on = projSourceHtml({ available: true, months: 4, incomeRatio: 0.96, spendRatio: 0.95, incomeLines: 1, spendLines: 1,
    incomeReceivedMonthly: 4800, spendLoggedMonthly: 950, incomePlannedMonthly: 5000, spendPlannedMonthly: 1000 }, "actuals");
  assert.match(on, /data-proj-source="actuals" aria-pressed="true"/);
  assert.match(on, /income 96% of plan, spending 95% — \$150\/mo worse\. Lines with nothing logged stay as planned/);
  assert.doesNotMatch(on, / title=/);
  assert.match(on, /id="projActualsHelp">Actuals: [\s\S]*1 income and 1 spending lines, plus one-offs/);
  assert.match(off, /aria-describedby="projActualsHelp"/);
});

test("Home → Review: a first-time intro, then one step at a time with progress", async function(){
  const { monthReviewHtml, setReviewStep, dismissReviewIntro } = await import("../src/components/monthreview.js");
  var keep = { income: state.income, incomeLog: state.incomeLog, transactions: state.transactions, accounts: state.accounts, monthReviews: state.monthReviews, properties: state.properties, assets: state.assets, debts: state.debts };
  try {
    state.income = [{ id: "t", what: "Tutoring", incomeType: "Net", amount: 300, freq: "Monthly" }];
    state.incomeLog = []; state.transactions = []; state.properties = []; state.debts = []; state.monthReviews = {};
    state.assets = [{ id: "c1", what: "Pot", category: "Cash", amount: 50, history: [{ date: "2026-09-10", value: 50 }] }];
    state.accounts = [{ name: "Card One", type: "credit", statementStartDay: 1 }, { name: "Bank One", type: "savings", link: "asset:c1" }];
    var intro = monthReviewHtml("2026-09", "2026-10-03");
    assert.match(intro, /<h2>September 2026<\/h2>/);
    assert.match(intro, /data-mr-intro-ok>Start the review/);
    dismissReviewIntro();
    var html = monthReviewHtml("2026-09", "2026-10-03");
    assert.match(html, /Step 1 of 5<\/div><h3>Did the money you expected arrive\?<\/h3>/);
    assert.match(html, /data-mr-log="income:t"/);
    assert.match(html, /data-mr-to="1">Skip for now/);
    setReviewStep(1);
    assert.match(monthReviewHtml("2026-09", "2026-10-03"), /data-mr-statement="Card One"/);
    setReviewStep(2);
    var bal = monthReviewHtml("2026-09", "2026-10-03");
    assert.match(bal, /1 balance was last updated before the month ended/);
    assert.match(bal, /data-mr-go="accounts"/);
    setReviewStep(4);
    var sum = monthReviewHtml("2026-09", "2026-10-03");
    assert.match(sum, /<h3>How did the month go\?<\/h3>/);
    assert.match(sum, /data-mr-done="2026-09">Mark September 2026 reviewed/);
    assert.match(sum, /class="mr-step-dot is-current is-todo" data-mr-to="4"/);
  } finally { Object.assign(state, keep); }
});

test("Home summary: net worth, the month, bills and to-dos", async function(){
  const { homeSummaryHtml, upcomingBills } = await import("../src/components/home.js");
  var keep = { netWorthLog: state.netWorthLog, transactions: state.transactions, lastBackupDate: state.lastBackupDate, monthReviews: state.monthReviews, income: state.income, incomeLog: state.incomeLog };
  try {
    state.netWorthLog = [{ date: "2026-08-01", value: 100000 }, { date: "2026-10-01", value: 104000 }];
    state.transactions = [{ id: "x", date: "2026-09-20", amount: 80, linkedExpenseId: "e1" }];
    state.income = []; state.incomeLog = []; state.monthReviews = {}; state.lastBackupDate = "";
    var items = [{ id: "e1", what: "Phone", amount: 80, freq: "Monthly" }];
    var bills = upcomingBills(items, state.transactions, "2026-10-14", 14);
    assert.deepEqual(bills.map(function(b){ return b.what + "@" + b.due; }), ["Phone@2026-10-20"]);
    var html = homeSummaryHtml("2026-10-14", { netWorth: 105000, items: items, todos: [{ id: "review:2026-09", title: "Review September 2026", page: "dashboard", sub: "review", severity: "warn" }] });
    // Net worth is the glance's hero, a way to Accounts; the card that said it again under it went (the owner).
    assert.match(html, /class="home-glance-tile is-hero" data-home-go="networth">[\s\S]*?<b>\$105,000<\/b>/);
    assert.doesNotMatch(html, /data-home-card="nw"/);
    // Net worth is the page's one hero, with its line; the app assessment (November 2026): each figure once, so the
    // three tiles that said again what a card below says (the month, the next bill, Needs you's count) are gone.
    assert.match(html, /class="home-glance-tile is-hero" data-home-go="networth"><svg class="home-glance-spark"[^>]*aria-hidden="true"/);
    assert.match(html, /<span class="home-glance-chip">▲ \$5,000 since 1 Aug<\/span>/);
    assert.equal((html.match(/class="home-glance-tile/g) || []).length, 1, "the glance is net worth alone");
    assert.doesNotMatch(html, /data-glance-go="(month|needs)"/);
    // The month card says how it's going against the plan; what's left is Where you stand's, not said again here.
    assert.doesNotMatch(html, /Left from received/);
    assert.match(html, /data-home-card="month"><span class="home-k">[^<]+ <small class="home-k-sub">\d+ transactions? logged<\/small><\/span>/);
    assert.match(html, /<div class="home-top">[\s\S]*data-home-card="glance"[\s\S]*<\/div>/);
    assert.doesNotMatch(html.replace(/<[^>]*>/g, ""), /\b\d{4}-\d{2}-\d{2}\b/);
    assert.match(html, /Phone<\/span><em class="">20 Oct<\/em><b>\$80<\/b>/);
    // Today leads with pictures: each bar says in words what it draws; each bill has a date chip.
    assert.match(html, /class="home-meter-track" role="img" aria-label="Spent \$\d[\d,]* of \$80 planned, \d+%(; \d+% of the month gone)?"/);
    assert.match(html, /aria-label="Received \$0 of \$0 planned"/);
    assert.match(html, /<span class="home-date " aria-hidden="true"><b>20<\/b><small>Oct<\/small><\/span>/);
    // "Paid": log the bill from where it's listed, pre-filled.
    assert.match(html, /data-bill-paid="e1" data-bill-due="2026-10-20" data-bill-amount="80" aria-label="Log Phone as paid">Paid<\/button>/);
    // #305: a To do row carries the same attributes as the bell's, and is followed the same way.
    assert.match(html, /class="home-todo-btn warn" data-notif-id="review:2026-09" data-notif-page="dashboard" data-notif-sub="review"><span class="att-icon att-warn" aria-hidden="true"><svg[^>]*><path d="[^"]*"\/><\/svg><\/span><span class="home-todo-title">Review September 2026<\/span>/);
    // More than four: the first four, and a way to the rest.
    var many = [1, 2, 3, 4, 5, 6].map(function(i){ return { id: "t" + i, title: "Thing " + i, page: "accounts", severity: "info" }; });
    var html2 = homeSummaryHtml("2026-10-14", { netWorth: 105000, items: items, todos: many });
    assert.equal((html2.match(/class="home-todo-btn/g) || []).length, 4);
    assert.match(html2, /data-open-bell>All 6 to-dos/);
  } finally { Object.assign(state, keep); }
});

test("Today gives purchase bills their own actions and counts the bills beyond the first four", async function(){
  const { homeSummaryHtml } = await import("../src/components/home.js");
  const { purchaseBillReminders } = await import("../src/lib/notifications.js");
  const property = {id:"home", what:"Example <Home>", purchaseBills:[
    {id:"invoice", what:"Title searches", dueDate:"2026-11-03", amount:null},
    {id:"late", what:"Conveyancing", dueDate:"2026-11-01", amount:1200},
    ...[4, 5, 6].map(day => ({id:"bill-"+day, what:"Valuation fee "+day, dueDate:"2026-11-0"+day, amount:200}))
  ]};
  const todos = purchaseBillReminders({properties:[property]}, "2026-11-03");
  const html = homeSummaryHtml("2026-11-03", {items:[], todos, know:false});
  assert.match(html, /home-needs attn-bad[^>]*><div class="home-needs-head"><h2 class="home-k">Needs you \(5\)/);
  // V4 slice 1: one ranked queue, no group headings — the overdue bill first, its action in place.
  assert.doesNotMatch(html, /Property purchase bills/);
  assert.match(html, /home-queue[\s\S]*?Conveyancing · Example &lt;Home&gt;[\s\S]*?Overdue since .*\$1,200 remaining[\s\S]*?Log payment[\s\S]*?Title searches[\s\S]*?Confirm invoice/);
  assert.equal((html.match(/data-notif-action="purchasebill"/g) || []).length, 4);
  assert.match(html, /data-open-bell>All 5 to-dos/);
});

// The follow-up review: a few percent's move in net worth drew as a spike filling the hero card. The line spans at least a fifth.
test("Today's net worth line doesn't stretch a small move to the card's full height", async function(){
  const { sparkHtml } = await import("../src/components/home.js");
  const ys = function(html){ return (html.match(/class="line" d="([^"]+)"/)[1].match(/,(\d+(?:\.\d+)?)/g) || []).map(function(v){ return Number(v.slice(1)); }); };
  var small = ys(sparkHtml([{ value: 100000 }, { value: 106500 }, { value: 100500 }]));
  assert.ok(Math.max.apply(null, small) - Math.min.apply(null, small) < 25, "a 6.5% blip stays a small bump: " + small.join());
  var big = ys(sparkHtml([{ value: 100000 }, { value: 150000 }]));
  assert.ok(Math.max.apply(null, big) - Math.min.apply(null, big) > 60, "a real change still fills the card");
  assert.ok(sparkHtml([{ value: 0 }, { value: 0 }]).includes("<svg"), "a flat zero line still draws");
});

// The follow-up review (November 2026), on a real household: a purchase's money in the week's recap, a pot's spending
// unsaid beside the month's Spent, and one red to-do turning Needs you's whole card red.
test("Today: the week leaves out property money, the month says what pots paid, Needs you is red only for a late bill", async function(){
  const { homeSummaryHtml, weekRecapFor } = await import("../src/components/home.js");
  var keep = { netWorthLog: state.netWorthLog, transactions: state.transactions, purchases: state.purchases, shared: state.shared, monthReviews: state.monthReviews, income: state.income, incomeLog: state.incomeLog };
  try {
    (await import("../src/calc/ledger.js")).setPeriod(null, "", "2026-10-14"); // the header on this month
    state.netWorthLog = []; state.income = []; state.incomeLog = []; state.monthReviews = {};
    state.purchases = [{ id: "b1", what: "1 Example St", costs: [] }];
    state.transactions = [
      { id: "a", date: "2026-10-06", amount: 60, linkedExpenseId: "e1" },
      { id: "b", date: "2026-10-06", amount: 40, linkedExpenseId: "pot" },
      { id: "c", date: "2026-10-07", amount: 50000, forProperty: "b1", forCost: "deposit" }
    ];
    var items = [{ id: "e1", what: "Groceries", amount: 400, freq: "Monthly", classification: "Needs" }, { id: "pot", what: "Gifts", amount: 600, freq: "Yearly", irregular: true, classification: "Wants" }];
    var w = weekRecapFor("2026-10-14", 0); // 5–11 Oct, the last full week
    assert.equal(w.spent, 100, "the deposit is not the week's spending");
    var html = homeSummaryHtml("2026-10-14", { netWorth: 1, items: items, todos: [{ id: "budget:over", title: "Over budget this month", page: "expenses", sub: "budget", severity: "bad" }], know: false });
    assert.match(html, /<p class="home-note home-pots">Plus \$40 paid from set-aside pots/);
    assert.match(html, /class="home-card home-needs" data-home-card="needs">/, "a red to-do marks itself, not the card");
    assert.match(html, /class="home-todo-btn bad"/);
  } finally { Object.assign(state, keep); (await import("../src/calc/ledger.js")).setPeriod(null, ""); }
});

test("Home summary for an empty household: the month and net worth say what's missing, not $0 (#309)", async function(){
  const { homeSummaryHtml } = await import("../src/components/home.js");
  var keys = ["netWorthLog", "transactions", "income", "incomeLog", "monthReviews", "assets", "properties", "debts", "shared", "home"];
  var keep = {}; keys.forEach(function(k){ keep[k] = state[k]; });
  try {
    state.netWorthLog = []; state.transactions = []; state.income = []; state.incomeLog = []; state.monthReviews = {};
    state.assets = []; state.properties = []; state.debts = []; state.shared = [];
    var html = homeSummaryHtml("2026-10-14", { netWorth: 0, items: [], todos: [] });
    assert.match(html, /home-month is-empty[\s\S]*Nothing planned or logged yet[\s\S]*data-go="expenses\/income">Go to Income →/);
    assert.match(html, /home-nw is-empty[\s\S]*Nothing you own or owe is entered yet[\s\S]*data-go="networth">Go to Accounts →/);
    assert.doesNotMatch(html, /\$0\b/, "no $0 figures for a household with nothing in it");
    assert.doesNotMatch(html, /undefined|NaN/);
    // Something owned: the card is the figure again.
    state.assets = [{ id: "a1", what: "Bank One savings", category: "Cash", amount: 500 }];
    assert.match(homeSummaryHtml("2026-10-14", { netWorth: 500, items: [], todos: [] }), /data-home-go="networth">[\s\S]*?<b>\$500<\/b>/);
  } finally { Object.assign(state, keep); }
});

test("V4 slice 1: Today opens with a verdict, one ranked queue, and what's next", async function(){
  const { homeSummaryHtml } = await import("../src/components/home.js");
  var items = [{ id: "rent", what: "Rent", amount: 620, freq: "Monthly", dueDay: 16, billKind: "bill" }];
  var keepTx = state.transactions;
  state.transactions = [{ id: "tx-rent", date: "2026-09-16", what: "Rent", amount: 620, category: "Housing", linkedExpenseId: "rent" }];
  var todos = [
    { id: "suggest:1", title: "2 budget lines suggested", page: "expenses", sub: "budget", severity: "info", type: "budgetsuggest" },
    { id: "review:2026-09", title: "Review September 2026", page: "dashboard", sub: "review", severity: "warn", type: "review" }
  ];
  var html = homeSummaryHtml("2026-10-14", { netWorth: 105000, items: items, todos: todos, know: false,
    verdict: { tone: "good", headline: "You're fine until payday on 15 Oct.", detail: "Lowest projected balance before then: $900 on 14 Oct.", until: "2026-10-15" },
    inbox: { count: 3, titles: ["Import: 3 to check"], imports: 3, receipts: 0 } });
  // Verdict first, then the queue, then what's next, then the glance below.
  assert.ok(html.indexOf('data-home-card="verdict"') < html.indexOf('data-home-card="needs"'));
  assert.ok(html.indexOf('data-home-card="needs"') < html.indexOf('data-home-card="next"'));
  assert.ok(html.indexOf('data-home-card="next"') < html.indexOf('data-home-card="glance"'));
  assert.match(html, /home-verdict is-good[\s\S]*You&#39;re fine until payday on 15 Oct\./);
  // One ranked list, no group headings: the warn to-do and the inbox before the suggestion.
  assert.doesNotMatch(html, /Bills this week|Automatic payments|Property purchase bills/);
  assert.ok(html.indexOf("Review September 2026") < html.indexOf("Budget inbox — 3 to look at"));
  assert.ok(html.indexOf("Budget inbox — 3 to look at") < html.indexOf("2 budget lines suggested"));
  assert.match(html, /data-queue-inbox>[\s\S]*Import: 3 to check[\s\S]*Review<\/span>/);
  // The count is bills + to-dos + inbox items.
  assert.match(html, /Needs you \(6\)/);
  // What's next is dated things in order, with the bills calendar a tap away.
  assert.match(html, /data-home-card="next"><h2 class="home-k">What's next<\/h2>[\s\S]*Rent[\s\S]*Bills calendar →/);
  // An empty queue says so, with the verdict's date — an empty queue is a feature.
  var empty = homeSummaryHtml("2026-10-14", { netWorth: 105000, items: [], todos: [], know: false,
    verdict: { tone: "good", headline: "You're fine until payday on 15 Oct.", detail: "x", until: "2026-10-15" },
    inbox: { count: 0, titles: [], imports: 0, receipts: 0 } });
  assert.match(empty, /Needs you<\/h2><button type="button" class="ask-pip-btn" data-ask-pip="What bills are due this week\?" aria-label="Ask Pip about what needs you">Ask Pip<\/button><\/div><p class="ledger-note empty-state home-note" data-empty="done">Nothing needs you\. You&#39;re fine until 15 Oct\.<\/p>/);
  state.transactions = keepTx;
});

test("an empty state names its next step as a control, or says there's nothing to do (#255 step 3)", async function(){
  const { emptyStateHtml } = await import("../src/lib/empty.js");
  assert.match(emptyStateHtml("No accounts <yet>.", { add: "#addAccountBtn", label: "+ Add account" }),
    /^<p class="ledger-note empty-state">No accounts &lt;yet&gt;\. <button type="button" class="link-btn empty-state-go" data-empty-add="#addAccountBtn">\+ Add account<\/button><\/p>$/);
  assert.match(emptyStateHtml("Needs a person.", { go: "expenses/income", label: "Go to Income →" }), /data-go="expenses\/income">Go to Income →/);
  assert.match(emptyStateHtml("Up above.", { scroll: "#sharedGroups", label: "Go ↑" }), /data-empty-scroll="#sharedGroups"/);
  assert.match(emptyStateHtml("Pick one.", { attrs: { "data-asset-person-filter": "" }, label: "Show everyone" }), /data-asset-person-filter="">Show everyone/);
  assert.match(emptyStateHtml("All clear.", { done: true }), /data-empty="done">All clear\.<\/p>$/);
  assert.match(emptyStateHtml("Add one below.", { beside: true }), /data-empty="beside">Add one below\.<\/p>$/);
  assert.throws(function(){ emptyStateHtml("No next step."); }, /needs its next step/);
  assert.throws(function(){ emptyStateHtml("x", { attrs: { onclick: "y" }, label: "z" }); }, /Not a data attribute/);
});

test("a report with nothing to show says what it needs, not a table of $0 (#255 step 3)", async function(){
  const { reportIsEmpty, reportEmptyHtml } = await import("../src/components/reports.js");
  const columns = [{ key: "m", label: "Month" }, { key: "in", label: "In", num: true }, { key: "out", label: "Out", num: true }];
  assert.equal(reportIsEmpty({ key: "cashflow", columns, rows: [] }), true);
  assert.equal(reportIsEmpty({ key: "cashflow", columns, rows: [{ cells: { m: "Jul", in: 0, out: 0 } }, { cells: { m: "Aug", in: "", out: null } }] }), true);
  assert.equal(reportIsEmpty({ key: "cashflow", columns, rows: [{ cells: { m: "Jul", in: 0, out: 12.5 } }] }), false);
  assert.match(reportEmptyHtml({ key: "cashflow" }), /needs money in and out[\s\S]*data-go="expenses\/spending">Go to Transactions →/);
  assert.match(reportEmptyHtml({ key: "tax" }), /Gross income row with a Person[\s\S]*data-go="expenses\/income"/);
  assert.match(reportEmptyHtml({ key: "unknown" }), /data-empty="done"/);
});

test("the period button and menu render the selected year and its months", async function(){
  const { periodMenuHtml, periodButtonHtml } = await import("../src/components/period.js");
  const { setPeriod } = await import("../src/calc/ledger.js");
  var keep = state.yearBasis;
  try {
    state.yearBasis = "financial";
    setPeriod(2023, "2023-09", "2025-03-10");
    var btn = periodButtonHtml("2025-03-10");
    assert.match(btn, /FY23\/24 · Sep/);
    assert.match(btn, /not today/);
    var menu = periodMenuHtml("2025-03-10", "2022-08-01");
    assert.match(menu, /data-period-year="2024"[^>]*>FY24\/25 <small>now<\/small>/);
    assert.match(menu, /class="period-chip active" aria-pressed="true" data-period-year="2023"/);
    assert.match(menu, /data-period-year="2022"/);
    assert.doesNotMatch(menu, /data-period-year="2021"/);
    assert.match(periodMenuHtml("2025-03-10", null), /data-period-year="2022"/);
    assert.match(menu, /class="period-chip active" data-period-month="2023-09"/);
    assert.match(menu, /data-period-month="2024-06"/);
    assert.match(menu, /data-period-today>Back to today/);
    setPeriod(null, "", "2025-03-10");
    assert.doesNotMatch(periodButtonHtml("2025-03-10"), /not today/);
    assert.match(periodMenuHtml("2025-03-10", null), /data-period-month="2025-04" disabled/);
  } finally { state.yearBasis = keep; setPeriod(null, ""); }
});

test("Accounts page: grouped cards with balances, a card's available limit, and loose balances", async function(){
  const { accountsPageHtml, openAccounts } = await import("../src/components/accounts.js");
  var keep = { accounts: state.accounts, assets: state.assets, debts: state.debts, properties: state.properties };
  try {
    state.assets = [
      { id: "as1", what: "Savings pot", category: "Cash", amount: 4200, interestRate: 4.5, history: [{ date: "2026-09-01", value: 4000 }, { date: "2026-10-01", value: 4200 }] },
      { id: "as2", what: "Cash at home", category: "Cash", amount: 300, history: [] }
    ];
    state.debts = [{ id: "d1", what: "Card", balance: 700, history: [] }, { id: "d2", what: "Car loan", balance: 9000 }];
    state.properties = [{ id: "p1", what: "1 Example St", loans: [{ id: "l1", what: "Example mortgage", balance: 100000 }] }];
    state.accounts = [{ id: "a1", name: "Bank One", type: "savings", link: "asset:as1" }, { id: "a2", name: "Fern Card", type: "credit", statementStartDay: 3, limit: 5000, link: "debt:d1" }, { id: "a3", name: "Spare", type: "everyday", link: "" }];
    openAccounts.a2 = true;
    openAccounts.a1 = true;
    var html = accountsPageHtml("2026-10-18");
    assert.match(html, /<div class="acct-layout-columns"><div><div class="acct-group"><div class="acct-group-title">Bank accounts/);
    assert.match(html, /<\/div><div><div class="acct-group"><div class="acct-group-title">Credit cards/);
    assert.match(html, /<\/div><\/div><div class="acct-group acct-loose">/);
    assert.match(html, /\$4,200/);
    assert.match(html, /−\$700/);
    assert.match(html, /\$4,300 of \$5,000 available/);
    assert.match(html, /no balance/);
    assert.match(html, /class="acct-mgmt-limit field-control"[^>]*value="5000"/);
    assert.match(html, /data-acct-adopt="debt:d2" data-acct-adopt-type="loan"/);
    assert.match(html, /Interest rate<\/span><b>4\.5% p\.a\./);
    assert.match(html, /<summary>Balance history<\/summary>/);
    assert.match(html, /id="accountsUnlinkedCash"/);
    assert.match(html, /id="cash-card-asset:as2"/);
    assert.match(html, /<span>Total owed<\/span><b class="owed">−\$109,700<\/b><small>Includes property loans<\/small>/);
    state.accounts = state.accounts.filter(function(a){ return a.type !== "credit"; });
    var oneGroup = accountsPageHtml("2026-10-18");
    assert.match(oneGroup, /Bank accounts/);
    assert.doesNotMatch(oneGroup, /acct-layout-columns/);
  } finally { delete openAccounts.a2; delete openAccounts.a1; Object.assign(state, keep); }
});

test("property Tax tab: the year's rental result line by line, and each owner's share", async function(){
  const { propertyTaxTabHtml, propertyTabsFor } = await import("../src/components/properties.js");
  var p = { id: "p9", what: "1 Example St", kind: "IP", ownership: {}, income: [{ what: "Rent", amount: 2000, freq: "Monthly" }], expenses: [{ what: "Rates", amount: 2400, freq: "Yearly" }], loans: [] };
  var html = propertyTaxTabHtml(p);
  assert.match(html, /Rent<\/span><b>\$24,000/);
  assert.match(html, /Expenses<\/span><b>−\$2,400/);
  assert.match(html, /Net rental income<\/span><b>\$21,600/);
  assert.deepEqual(propertyTabsFor(p).map(function(t){ return t.key; }), ["overview", "money", "loans", "income", "activity", "tax", "sale"]);
  assert.deepEqual(propertyTabsFor({ kind: "PPOR" }).map(function(t){ return t.key; }), ["overview", "money", "loans", "income"]);
});

test("Keeping your data safe: backups, the folder option and the passcode", async function(){
  const { safekeepingHtml } = await import("../src/components/safekeeping.js");
  var keep = state.lastBackupDate;
  try {
    state.lastBackupDate = "2026-08-01";
    var html = safekeepingHtml(null, "2026-10-18");
    assert.match(html, /78 days ago, worth making a new one/);
    assert.match(html, /data-sk="export"/);
    assert.match(html, /Needs Chrome or Edge/, "no folder API under Node");
    assert.match(html, /data-sk="pass-set">Set a passcode/);
    assert.match(html, /Household data in this browser is stored without encryption/);
    assert.match(html, /data-sk="file-open">Open a backup file/);
    const noAttachments = safekeepingHtml(null, "2026-10-18", { total:0, available:0, bytes:0, missing:[] });
    assert.match(noAttachments, /data-empty="done">No receipts or invoices attached yet\./);
    html = safekeepingHtml(null, "2026-10-18", { total:2, available:1, bytes:24576, missing:[{name:"Example <invoice>.pdf"}] });
    assert.match(html, /1 of 2 available on this device · 24 KB/);
    assert.match(html, /1 file missing from an export<\/summary><ul><li>Example &lt;invoice&gt;\.pdf/);
    assert.match(html, /data-sk="recover-backup">Recover from a backup/);
  } finally { state.lastBackupDate = keep; }
});

test("Safekeeping describes Dropbox credentials before connection and during Dropbox sync", async function(){
  const { safekeepingHtml } = await import("../src/components/safekeeping.js");
  const { setSyncLocal } = await import("../src/lib/foldersync.js");
  const key = "wealthPlanner.sync", saved = localStorage.getItem(key);
  try {
    setSyncLocal({ on:false });
    assert.match(safekeepingHtml(null, "2026-10-18"), /Dropbox connection credentials in local storage without encryption/);
    setSyncLocal({ on:true, via:"dropbox" });
    assert.match(safekeepingHtml(null, "2026-10-18"), /Turn off sync to remove them from this device/);
    setSyncLocal({ on:true, via:"folder" });
    assert.doesNotMatch(safekeepingHtml(null, "2026-10-18"), /Dropbox connection credentials/);
  } finally {
    if(saved === null) localStorage.removeItem(key);
    else localStorage.setItem(key, saved);
  }
});

test("year-end pack: the year's status steps and the hand-off buttons", async function(){
  const { yearEndHtml, yearEndStatus } = await import("../src/components/yearend.js");
  const { setPeriod } = await import("../src/calc/ledger.js");
  var keep = { monthReviews: state.monthReviews, transactions: state.transactions, taxYears: state.taxYears, yearBasis: state.yearBasis };
  try {
    state.yearBasis = "financial";
    state.monthReviews = { "2025-07": { done: "2025-08-02" }, "2025-08": { done: "2025-09-01" } };
    state.transactions = [{ date: "2025-09-10", amount: 20 }, { date: "2026-08-01", amount: 5 }];
    state.taxYears = {};
    setPeriod(2025, "");
    var st = yearEndStatus(2025, "2026-10-18");
    assert.equal(st.over, true);
    assert.equal(st.months, 12);
    assert.equal(st.reviewed, 2);
    assert.equal(st.transactions, 1);
    var html = yearEndHtml("2026-10-18");
    assert.match(html, /FY25\/26 is over/);
    assert.match(html, /2 of 12 months marked reviewed/);
    assert.match(html, /data-ye-print>Print the pack/);
    assert.match(html, /Transactions \(CSV\) · 1/);
  } finally { Object.assign(state, keep); setPeriod(null, ""); }
});

test("Checks list: Looks right on each, and the hidden ones with Show again", async function(){
  const { healthHtml } = await import("../src/components/health.js");
  var html = healthHtml([{ id: "x1", severity: "warn", title: "Two lines look entered twice", detail: "“Gym”", where: { page: "expenses", sub: "budget" } }], [{ id: "x2", severity: "warn", title: "A card limit" }]);
  assert.match(html, /data-hc-dismiss="x1">Looks right/);
  assert.match(html, /1 marked “looks right”/);
  assert.match(html, /data-hc-undismiss="x2">Show again/);
  assert.match(healthHtml([], []), /Nothing to fix/);
});

test("Plan → Retirement: asks for an age, then answers with levers and links", async function(){
  const { retirementHtml } = await import("../src/components/retirement.js");
  var keep = state.fire;
  try {
    state.fire = { currentAge: null, retireAge: null, preservationAge: 60 };
    assert.match(retirementHtml("2026-10-18"), /Enter a planning age/);
    state.fire = { currentAge: 40, retireAge: null, preservationAge: 60 };
    var html = retirementHtml("2026-10-18");
    assert.match(html, /What changes it/);
    assert.match(html, /data-rt="retireAge"/);
    assert.match(html, /Super cap room this year/);
    // v3.139.0: the headline says which kind of age it is.
    assert.match(html, /9 runs (of|in) 10|same return every year|not before 75/);
  } finally { state.fire = keep; }
});

test("First-run setup: every step renders and the last offers the import", async function(){
  const { startFirstRun, firstRun, firstRunHtml } = await import("../src/components/firstrun.js");
  startFirstRun();
  firstRun.answers.people[0].name = "Alex";
  var html = "";
  for(var i = 0; i < 5; i++){ firstRun.step = i; html = firstRunHtml(); assert.match(html, /role="dialog"/); }
  assert.match(html, /data-fr-finish="import"/);
});

test("Investments → Shares: the price sheet card and its template", async function(){
  const { priceSheetCardHtml } = await import("../src/components/pricesheet.js");
  const { priceSheetGrid } = await import("../src/lib/backup.js");
  var keepA = state.assets, keepP = state.priceSheet;
  try {
    state.assets = [{ category: "Shares", what: "Fern Fund", symbol: "FRN", market: "ASX", quantity: 10, lots: [] }, { category: "Shares", what: "Coin", symbol: "BTC", market: "Crypto", quantity: 0.1 }];
    state.priceSheet = { url: "https://docs.google.com/spreadsheets/d/abc/edit", lastRead: "", lastResult: { ok: true, at: "2026-02-01T00:00:00Z", updated: 2, backfilled: 10, backfilledHoldings: 2, notFound: [], unreadable: [] }, backfillFrom: "" };
    var html = priceSheetCardHtml();
    assert.match(html, /data-ps-copy/);
    assert.match(html, /2 prices updated/);
    var grid = priceSheetGrid("2024-02-01");
    assert.deepEqual(grid[0].slice(0, 2), ["Symbol", "Price"]);
    assert.equal(grid[0][3], "FRN");
    assert.match(grid[1][3], /GOOGLEFINANCE\("ASX:FRN","close",DATE\(2024,2,1\),TODAY\(\),"WEEKLY"\)/);
    assert.match(grid[1][5], /CURRENCY:BTCUSD","price"/);
    assert.equal(grid[2][1], '=GOOGLEFINANCE("BTCUSD")', "a crypto price takes no attribute");
    assert.equal(grid[1][1], '=GOOGLEFINANCE("ASX:FRN","price")');
  } finally { state.assets = keepA; state.priceSheet = keepP; }
});

test("Money → Trips: each trip with its budget, the line's year shared out, purchases to confirm, the plan form", async function(){
  const { tripsCardHtml, tripsUi } = await import("../src/components/trips.js");
  var keep = { projects: state.projects, trips: state.trips, shared: state.shared, transactions: state.transactions };
  try {
    state.shared = [{ id: "trips", what: "Holidays", freq: "Yearly", irregular: true, amount: 6000 }, { id: "cafe", what: "Coffee", freq: "Weekly", irregular: true, amount: 20 }];
    state.trips = [{ id: "t1", name: "Coast", from: "2027-03-10", to: "2027-03-13", lineId: "trips", budget: 900 },
      { id: "t2", name: "Mountains", from: "", to: "", month: "2027-04", lineId: "trips", budget: 2400 },
      { id: "t3", name: "Old trip", from: "2027-01-02", to: "2027-01-04", lineId: "trips", budget: 0 }];
    state.projects = [{ id: "p1", name: "Furnish <home>", propertyName: "2 Example St", budget: 12000 }];
    state.transactions = [{ id: "a", date: "2027-03-11", amount: 6, linkedExpenseId: "cafe", what: "FERN CAFE" }, { id: "b", date: "2027-03-12", amount: 280, linkedExpenseId: "trips", trip: "t1" }, { project: "p1", amount: 2350.25 }];
    var html = tripsCardHtml("2027-03-11");
    assert.match(html, /data-event-id="p1"><div class="trip-head"><div class="trip-main"><h3 class="section-title">Furnish &lt;home&gt;<\/h3><span>Paid from savings · 2 Example St/);
    assert.match(html, /\$2,350\.25<\/b><span>of \$12,000/);
    assert.match(html, /\$9,649\.75 left/);
    assert.match(html, /data-event-id="t1" data-trip-id="t1"><div class="trip-head"><div class="trip-main"><h3 class="section-title">Coast<\/h3><span>Paid from Holidays/);
    assert.match(html, /Coast[\s\S]*day 2 of 4[\s\S]*In progress/);
    assert.match(html, /\$280<\/b><span>of \$900/);
    assert.match(html, /\$620 left · \$206 a day for 3 days/);
    assert.match(html, /data-trip-confirm="t1"[^>]*>1 purchase on these days to confirm/);
    assert.match(html, /Mountains[\s\S]*Apr 2027 · dates to set[\s\S]*Planning/);
    assert.match(html, /<details class="trip-past">[\s\S]*Old trip/);
    assert.match(html, /Split across 3 events: \$3,300/);
    assert.match(html, /data-project-edit="new"/);
    assert.match(html, /class="btn btn-sm btn-danger" data-trip-del="t1">Remove<span class="visually-hidden"> Coast/);
    tripsUi.confirming = "t1";
    var open = tripsCardHtml("2027-03-11");
    assert.match(open, /data-trip-yes="t1" data-trip-tx="a">Yes, this event/);
    assert.match(open, /data-trip-all="t1">All 1 belong here/);
    assert.doesNotMatch(open, /NaN|undefined/);
    state.trips = [];
    state.projects = [];
    assert.match(tripsCardHtml("2027-03-11"), /Add a budget for an event/);
  } finally { Object.assign(state, keep); tripsUi.confirming = ""; }
});

test("Event budgets shows remaining repayments across active, past and savings events", async function(){
  const { tripsCardHtml } = await import("../src/components/trips.js");
  const saved = { projects:state.projects, trips:state.trips, eventSharing:state.eventSharing, transfers:state.transfers, transactions:state.transactions };
  try {
    state.projects = [{id:"dinner",name:"Family dinner",budget:120,splitWithFriends:true}];
    state.trips = [{id:"weekend",name:"Old <weekend>",from:"2026-11-13",to:"2026-11-15",budget:400,splitWithFriends:true},
      {id:"guest-trip",name:"Guest trip",from:"2026-12-10",budget:0,splitWithFriends:true}];
    state.transactions = [{id:"hotel",trip:"weekend",amount:600,date:"2026-11-13"}];
    state.transfers = [];
    state.eventSharing = [
      {id:"weekend",people:[{id:"maya",name:"Maya"},{id:"ben",name:"Ben"}],purchases:[
        {id:"hotel-split",transactionId:"hotel",paidBy:"household",shares:["household","maya","ben"].map(person=>({person,cents:1}))},
        {id:"dinner-split",what:"Dinner",paidBy:"maya",date:"2026-11-14",amount:180,shares:["household","maya","ben"].map(person=>({person,cents:1}))}
      ]},
      {id:"dinner",people:[{id:"jules",name:"Jules"}],purchases:[
        {id:"guest-meal",what:"Dinner",paidBy:"jules",date:"2026-11-23",amount:90,shares:["household","jules"].map(person=>({person,cents:1}))}
      ]},
      {id:"guest-trip",people:[{id:"sam",name:"Sam"},{id:"alex",name:"Alex"}],purchases:[
        {id:"guest-taxi",what:"Taxi",paidBy:"sam",date:"2026-11-25",amount:40,shares:["sam","alex"].map(person=>({person,cents:1}))}
      ]}
    ];
    const queue = () => tripsCardHtml("2026-11-30").split('<ul class="trip-list">')[0];
    assert.match(queue(), /To collect<\/dt><dd>\$340/);
    assert.match(queue(), /To pay<\/dt><dd>\$45/);
    assert.match(queue(), /aria-label="Settle up for Old &lt;weekend&gt;"/);
    assert.match(queue(), /Repayments between guests/);
    assert.match(tripsCardHtml("2026-11-30"), /<details class="trip-past">[\s\S]*Old &lt;weekend&gt;/);
    state.transfers = [
      {id:"repay-maya",amount:80,eventRepayment:{eventId:"weekend",from:"maya",to:"household"}},
      {id:"repay-ben",amount:260,eventRepayment:{eventId:"weekend",from:"ben",to:"household"}},
      {id:"repay-dinner",amount:45,eventRepayment:{eventId:"dinner",from:"household",to:"jules"}},
      {id:"repay-taxi",amount:20,eventRepayment:{eventId:"guest-trip",from:"alex",to:"sam"}}
    ];
    assert.doesNotMatch(queue(), /eventSettlementQueue/);
  } finally { Object.assign(state,saved); }
});

test("Property → rent panel: the statement form and the year's statements", async function(){
  const { rentPanelHtml } = await import("../src/components/properties.js");
  var p = { id: "p1", what: "1 Example St", kind: "IP", income: [{ what: "Rent", amount: 500, freq: "Weekly" }], expenses: [{ id: "wr", what: "Water rates" }],
    agentStatements: [{ id: "x", date: "2026-08-01", rent: 2000, water: 0, fees: 120, waterRates: 0, others: [], net: 1880, txIds: [] }] };
  var html = rentPanelHtml(p, "2026-09-01");
  assert.match(html, /Log a property manager statement/);
  assert.match(html, /data-as="waterRates"/);
  assert.doesNotMatch(html, /NaN|undefined/);
  // November 2026: amounts are money boxes, grouped as money in and paid out of it.
  assert.match(html, /<input type="text" id="as-rent-p1" class="field-control fbox-control has-pre"[^>]*data-as="rent"[^>]*data-money/);
  assert.match(html, /<div class="fsec span2">Money in<\/div>[\s\S]*<div class="fsec span2">Paid out of it<\/div>/);
});

test("Property → rent panel: a deleted account stays itself, and amounts read with their separators", async function(){
  const { rentPanelHtml, agentStatementFormValues } = await import("../src/components/properties.js");
  const keep = { accounts: state.accounts };
  try {
    state.accounts = [{ id: "a1", name: "Bank One" }];
    var html = rentPanelHtml({ id: "p1", what: "1 Example St", kind: "IP", income: [{ what: "Rent", amount: 500, freq: "Weekly", account: "Old account" }], expenses: [] }, "2026-09-01");
    assert.match(html, /<option value="Old account" selected>Old account \(deleted\)<\/option>/);
    var fields = { date: "2026-09-01", rent: "2,400", water: "", fees: "$184.80", waterRates: "1 000", otherAmount: "30", otherLine: "x", account: "Bank One" };
    var panel = { querySelector: function(sel){ var k = /data-as="([^"]+)"/.exec(sel)[1]; return { value: fields[k] }; } };
    var v = agentStatementFormValues(panel);
    assert.deepEqual([v.rent, v.fees, v.waterRates, v.others[0].amount], [2400, 184.8, 1000, 30]);
  } finally { Object.assign(state, keep); }
});

test("Property → rent panel: a short month names the reason from the statement", async function(){
  const { rentPanelHtml } = await import("../src/components/properties.js");
  const { householdYearWindow } = await import("../src/calc/ledger.js");
  var keep = { income: state.income, properties: state.properties, assets: state.assets, incomeLog: state.incomeLog, accounts: state.accounts };
  try {
    // The window is the household year to today, so the fixture dates come from it — the
    // rent is high enough that even one day in, the shortfall shows.
    var win = householdYearWindow();
    var p = { id: "p1", what: "1 Example St", kind: "IP",
      income: [{ what: "Rent", amount: 5000, freq: "Weekly", account: "Everyday Account" }],
      expenses: [{ id: "pmFee6", computed: true, what: "Property manager fee", amount: 350, freq: "Weekly" }],
      agentStatements: [{ id: "s1", date: win.start, rent: 20000, water: 0, fees: 140, waterRates: 50, others: [], net: 19810, txIds: [] }] };
    state.incomeLog = [{ id: "in1", date: win.start, amount: 500, target: "rent:p1" }];
    var html = rentPanelHtml(p, localDateStr());
    assert.match(html, /less than expected — Manager&#39;s fee/);
    assert.match(html, /Water rates/);
    assert.doesNotMatch(html, /NaN|undefined/);
  } finally { Object.assign(state, keep); }
});

// v3.209.0 (item 241): an investment property's year so far, actual beside the plan to date.
test("Property → Tax: the financial year so far, actual and plan to date", async function(){
  const { propertyActualHtml } = await import("../src/components/properties.js");
  var p = { id: "p1", what: "1 Example St", kind: "IP", income: [{ what: "Rent", amount: 500, freq: "Weekly" }], expenses: [], loans: [],
    agentStatements: [{ id: "a", date: "2026-08-01", rent: 2000, water: 0, fees: 120, waterRates: 0, others: [], net: 1880, incomeId: null, txIds: [] }] };
  var html = propertyActualHtml(p, "2026-09-30");
  assert.match(html, /FY26\/27 so far/);
  assert.match(html, /Plan to date/);
  assert.match(html, /1 statement/);
  assert.match(html, /2,000/);
  assert.doesNotMatch(html, /NaN|undefined/);
  assert.match(propertyActualHtml({ id: "p2", kind: "IP", income: [], expenses: [], loans: [] }, "2026-09-30"), /Nothing logged for this property yet/);
});

// v3.208.0 (item 240): an investment property's Overview says when its last statement was logged, with the way in.
test("Property → Overview: the last statement and Log a statement", async function(){
  const { statementLineHtml } = await import("../src/components/properties.js");
  var p = { id: "p1", what: "1 Example St", kind: "IP",
    agentStatements: [{ id: "a", date: "2026-07-01", net: 900 }, { id: "b", date: "2026-08-01", net: 1880 }] };
  var html = statementLineHtml(p);
  assert.match(html, /Last statement/);
  assert.match(html, /1,880/, "the latest one");
  assert.match(html, /data-as-open="p1"/);
  assert.match(statementLineHtml({ id: "p2", kind: "IP" }), /No property manager statement logged yet/);
  assert.equal(statementLineHtml({ id: "h", kind: "Home" }), "", "a home has no manager's statements");
  assert.doesNotMatch(html, /NaN|undefined/);
});

test("Reports → Month in detail renders a month and an empty one", async function(){
  const { monthDetailHtml, monthDetailUi } = await import("../src/components/monthdetail.js");
  var keep = { transactions: state.transactions, incomeLog: state.incomeLog };
  var keepMonth = { ...monthDetailUi };
  try {
    state.transactions = [{ id: "a", date: "2026-03-04", amount: 42, what: "Fern Cafe", linkedExpenseId: null, category: "Eating out" }];
    state.incomeLog = [{ id: "i", date: "2026-03-25", amount: 3000, target: "net:Alex" }];
    monthDetailUi.ym = "2026-03";
    var html = monthDetailHtml();
    assert.match(html, /March 2026/);
    assert.match(html, /What was different/);
    assert.match(html, /data-md-cat="Eating out"/);
    assert.match(html, /class="md-strip" role="group"/);
    assert.match(html, /aria-label="Mar 2026: in \$3,000, out \$42, left \$2,958" aria-pressed="true"/);
    assert.doesNotMatch(html, /role="listitem"/);
    assert.doesNotMatch(html, /NaN|undefined/);
    monthDetailUi.ym = "2020-01";
    const empty = monthDetailHtml();
    assert.match(empty, /Nothing logged for January 2020/);
    assert.match(empty, /aria-label="Jan 2020: in \$0, out \$0, left \$0" aria-pressed="true"/);
  } finally { Object.assign(state, keep); Object.assign(monthDetailUi, keepMonth); }
});

test("Reports → Net worth check builds a row per month", async function(){
  const { buildReport } = await import("../src/calc/reports.js");
  var rep = buildReport("nwcheck", { today: "2026-03-15" });
  assert.equal(rep.rows.length, 12);
  assert.equal(rep.rows[11].ym, "2026-03");
  assert.match(rep.rows[11].cells.month, /so far/);
});

// v3.107.0: a property's Overview reads as a summary first.
import { propertySummaryHtml } from "../src/components/properties.js";
test("propertySummaryHtml summarises a property, and skips what isn't known", () => {
  const ip = { id: "p1", what: "1 Example St", kind: "IP", value: 600000, purchasePrice: 500000, purchaseDate: "2022-03-01", landValue: 250000, state: "QLD",
    history: [{ date: "2026-01-31", value: 590000 }, { date: "2026-04-30", value: 600000 }], acquisitionCosts: [{ amount: 18000 }],
    loans: [{ what: "Loan A", balance: 400000, rate: 6, termYears: 30, repaymentType: "IO", offsetBalance: 20000 }],
    income: [{ amount: 520, freq: "Weekly" }], expenses: [{ amount: 2000, freq: "Yearly" }], pmFee: { percent: 0, flat: 0 }, ownership: {} };
  const html = propertySummaryHtml(ip);
  assert.match(html, /<dt>Value<\/dt><dd>\$600,000/);
  assert.match(html, /up \$10,000 since/);
  assert.match(html, /\$400,000 owed/);
  assert.match(html, /\$520\/wk/);
  assert.doesNotMatch(html, /NaN|undefined/);
  const bare = propertySummaryHtml({ id: "p2", what: "Home", kind: "PPOR", value: 0, history: [], loans: [], income: [], expenses: [] });
  assert.match(bare, /not recorded yet/);
  assert.doesNotMatch(bare, /<dt>Loans<\/dt>|<dt>Rent<\/dt>|NaN|undefined/);
});

// v3.108.0: a closed row carries its form as text (a script that never runs) until it opens; an open row has it inline.
import { modernPlainRowHtml as plainRow, rowEditSlot } from "../src/lib/ledger-table.js";
test("a closed row's edit form is text until the row opens", () => {
  const item = { id: "l1", what: "Groceries </script><b>", amount: 120, freq: "Weekly", classification: "Needs" };
  const closed = plainRow(item, 0, "shared", {}, { showClass: true });
  assert.match(closed, /<script type="text\/x-row-edit" class="m-row-edit-tpl"><div class="m-row-edit">/);
  assert.match(closed, /class="field-control fbox-control(?: has-pre)?(?: has-suf)? f-amount"/, "the form is still there, as text, for when it opens");
  assert.equal(closed.match(/<\/script>/gi).length, 1, "text someone typed can't end it early");
  assert.equal(rowEditSlot(false, '<p>a</p></SCRIPT><p>b</p>'), '<script type="text/x-row-edit" class="m-row-edit-tpl"><p>a</p><\\/SCRIPT><p>b</p></script>');
  const open = plainRow(item, 0, "shared", { "shared:0": true }, { showClass: true });
  assert.doesNotMatch(open, /<script|<template/);
  assert.match(open, /<div class="m-row open"[^>]*>.*<div class="m-row-edit">/s);
});

// v3.109.0: long lists put what's over plan first and stop at a handful.
import { capList } from "../src/components/expenses-lines.js";
import { rulesShown } from "../src/components/rules.js";
test("capList: over-plan first, most over first, then by size; capped unless shown in full", () => {
  const e = [{ k: "a", size: 50, over: 0 }, { k: "b", size: 10, over: 30 }, { k: "c", size: 90, over: -5 }, { k: "d", size: 20, over: 80 }];
  for (let i = 0; i < 10; i++) e.push({ k: "x" + i, size: i, over: 0 });
  const r = capList(e, 3, false);
  assert.deepEqual(r.shown.map(x => x.k), ["d", "b", "c"]);
  assert.equal(r.hidden, e.length - 3);
  assert.equal(capList(e, 3, true).hidden, 0);
  assert.equal(capList(e.slice(0, 5), 3, false).hidden, 0, "two over the cap isn't worth a button");
});
test("rulesShown finds by words or line, and sorts by use, newest or A–Z", () => {
  const rules = [{ match: "fern cafe", hits: 2, linkedExpenseId: "l1" }, { match: "bright energy", hits: 9 }, { match: "acme", hits: 0, account: "Credit Card" }];
  const label = r => r.linkedExpenseId === "l1" ? "Eating out" : "";
  assert.deepEqual(rulesShown(rules, label, { q: "", sort: "used" }).map(x => x.i), [1, 0, 2]);
  assert.deepEqual(rulesShown(rules, label, { q: "", sort: "new" }).map(x => x.i), [2, 1, 0]);
  assert.deepEqual(rulesShown(rules, label, { q: "", sort: "az" }).map(x => x.r.match), ["acme", "bright energy", "fern cafe"]);
  assert.deepEqual(rulesShown(rules, label, { q: "eating", sort: "used" }).map(x => x.i), [0]);
  assert.deepEqual(rulesShown(rules, label, { q: "credit", sort: "used" }).map(x => x.i), [2]);
});

// v3.117.0: the transaction table.
import { txGridHtml } from "../src/components/cashflow.js";
test("txGridHtml puts editable spending rows, read-only money in and an entry row in one table", () => {
  const tx = [{ date: "2026-10-01", what: "", amount: 42.5, linkedExpenseId: "g", account: "Card" }];
  const html = txGridHtml([
    { kind: "out", ref: 0, date: "2026-10-01", label: "Groceries", amount: 42.5 },
    { kind: "in", date: "2026-10-02", label: "Pay", amount: 1000, account: "Everyday" }
  ], { transactions: tx, lineOptions: id => '<option value="g"' + (id === "g" ? " selected" : "") + '>Groceries</option>', accountOptions: a => '<option>' + a + '</option>', today: "2026-10-05", picking: true });
  assert.match(html, /<tr class="txg-new">/);
  assert.match(html, /class="tx-amount field-control field-compact" data-tx-index="0" value="42.5"/);
  assert.match(html, /placeholder="Groceries"/);
  assert.match(html, /txg-ro txg-in.*\+\$1,000\.00/s);
  assert.match(html, /data-cf-pick="0"/);
  assert.doesNotMatch(html, /undefined|NaN/);
});

import { lifeEventsHtml } from "../src/components/lifeevents.js";
test("life events: the empty list and a filled one", () => {
  const keep = state.lifeEvents;
  try {
    state.lifeEvents = [];
    assert.match(lifeEventsHtml("2026-10-27"), /Nothing dated yet/);
    state.lifeEvents = [{ id: "e1", kind: "child", what: "Baby", year: 2028, years: 18, amount: 15000 }, { id: "e2", kind: "lump", what: "Sale", year: 2030, amount: 50000 }];
    const h = lifeEventsHtml("2026-10-27");
    assert.match(h, /data-le-id="e1"/); assert.match(h, /value="Baby"/);
    assert.equal((h.match(/data-le-field="years"/g) || []).length, 1); // a one-off has no length
  } finally { state.lifeEvents = keep; }
});

import { netWorthPageHtml } from "../src/components/networth.js";
test("net worth page: cash goes to its bank account, other groups link to details", () => {
  const keep = { a: state.assets, p: state.properties, d: state.debts };
  try {
    state.assets = [{ id: "a1", what: "Savings", category: "Cash", amount: 20000 }]; state.properties = []; state.debts = [{ id: "d1", what: "Card", balance: 500 }];
    const h = netWorthPageHtml();
    assert.match(h, /nw-group/); assert.match(h, /data-go="accounts" data-go-record="[^"]+">Savings/); assert.match(h, /data-detail="debt"/);
    state.assets = []; state.debts = [];
    assert.match(netWorthPageHtml(), /Nothing here yet/);
  } finally { state.assets = keep.a; state.properties = keep.p; state.debts = keep.d; }
});

test("each net worth card ends with what its page holds; Cash and Debts add rows only where they have such things", () => {
  const keep = { a: state.assets, p: state.properties, d: state.debts, ac: state.accounts };
  try {
    // Cash held in a bank account (linked) and Shares; a card, no property.
    state.accounts = [{ id: "x1", name: "Bank One", type: "everyday", link: "asset:a1" }];
    state.assets = [{ id: "a1", what: "Everyday", category: "Cash", amount: 2000 }, { id: "s1", what: "ABC", category: "Shares", amount: 5000, quantity: 10 }];
    state.properties = []; state.debts = [{ id: "d1", what: "Card", balance: 500 }];
    let h = netWorthPageHtml();
    assert.match(h, /class="nw-foot-link" data-go="assets\/Shares">Performance, winners and losers/);
    assert.equal((h.match(/data-go="accounts">All accounts and cards/g) || []).length, 2, "Cash and Debts both go to Bank accounts");
    assert.doesNotMatch(h, /Cash not in an account|data-go="assets\/Offsets"|Property loans/, "nothing to show, no row for it");
    assert.match(h, /All accounts and cards<span class="visually-hidden"> \(Cash\)<\/span>/, "the name says which card");
    // Cash outside any bank account, and a property loan with an offset.
    state.assets.push({ id: "a2", what: "Cash at home", category: "Cash", amount: 300 });
    state.properties = [{ id: "p1", what: "1 Example St", kind: "IP", value: 600000, loans: [{ id: "l1", what: "Loan", balance: 400000, offsetBalance: 10000 }] }];
    h = netWorthPageHtml();
    assert.match(h, /data-go="accounts" data-go-record="acct-card-x1">Everyday/);
    assert.match(h, /data-go="accounts" data-go-record="cash-card-asset:a2">Cash at home/);
    assert.match(h, /data-go="accounts" data-go-record="cash-card-offset:l1">Loan offset/);
    assert.match(h, /data-go="properties">Property loans/);
    assert.match(h, /data-go="properties">Loans, income and costs/);
  } finally { state.assets = keep.a; state.properties = keep.p; state.debts = keep.d; state.accounts = keep.ac; }
});

import { autoPricesCardHtml, autoPricesResultText } from "../src/components/autoprices.js";
test("the automatic prices card, before and after a read", () => {
  const keep = state.autoPrices;
  try {
    state.autoPrices = { on: true, crypto: true, fx: true, lastRead: "", lastResult: null };
    assert.match(autoPricesCardHtml(), /data-ap="crypto"/); assert.match(autoPricesCardHtml(), /Not read yet/);
    state.autoPrices.lastResult = { ok: true, at: "2026-10-27T00:00:00Z", updated: 3, fx: true, missing: ["ZZZ"], problems: [], fileDate: "2026-10-24" };
    assert.match(autoPricesResultText(state.autoPrices.lastResult), /3 prices updated \(closes of 2026-10-24\) · USD → AUD refreshed · not in the price file: ZZZ/);
    state.autoPrices.on = false;
    assert.doesNotMatch(autoPricesCardHtml(), /data-ap="crypto"/);
  } finally { state.autoPrices = keep; }
});

test("the transfer form opens filled in for a card repayment", async function(){
  const { transferFormHtml, transferForm } = await import("../src/components/cashflow.js");
  var keep = state.accounts;
  try {
    state.accounts = [{ name: "Everyday", type: "everyday" }, { name: "Card A", type: "credit" }];
    transferForm.preset = { from: "Everyday", to: "Card A", amount: 321.5, what: "Card A repayment" };
    var html = transferFormHtml("2026-10-28");
    assert.match(html, /data-tf="from">[^]*?<option value="Everyday" selected>/);
    assert.match(html, /data-tf="to">[^]*?<option value="Card A" selected>/);
    assert.match(html, /data-tf="amount"[^>]*value="321.5"/);
    transferForm.preset = null;
    assert.doesNotMatch(transferFormHtml("2026-10-28"), / selected>/);
  } finally { state.accounts = keep; transferForm.preset = null; }
});

test("statements waiting in the Statements folder are listed, or where to put them", async function(){
  const { inboxNoteHtml } = await import("../src/components/bank-import.js");
  assert.equal(inboxNoteHtml([], []), "");
  assert.match(inboxNoteHtml([], ["your Dropbox app folder"]), /Statements<\/b> folder in your Dropbox app folder/);
  var files = [1, 2, 3, 4].map(function(i){ return { name: "Bank One " + i + ".csv", label: "Dropbox" }; });
  var html = inboxNoteHtml(files, ["your Dropbox app folder"]);
  assert.match(html, /4 statements are waiting in Dropbox → Statements/);
  assert.match(html, /and 1 more/);
  assert.match(html, /data-inbox-next/);
  assert.match(inboxNoteHtml(files.slice(0, 1), []), /Review it/);
});

test("the statement under review is named, not offered again", async function(){
  const { inboxNoteHtml } = await import("../src/components/bank-import.js");
  var files = [{ name: "a.csv", label: "Dropbox" }, { name: "b.csv", label: "Dropbox" }];
  var html = inboxNoteHtml(files, [], files[0]);
  assert.match(html, /Reviewing <b>a.csv<\/b>/);
  assert.match(html, /One more is waiting/);
  assert.doesNotMatch(html, /data-inbox-next/);
});

test("a home being bought: its card says the price, the settlement, what's paid and the cash needed", async function(){
  const { buyingHtml } = await import("../src/components/buying.js");
  const p = { id: "b1", what: "1 Example St <&>", kind: "PPOR", price: 600000, deposit: 60000, loanAmount: 480000, settlementDate: "2026-12-20", stateCode: "",
    costs: [{ id: "c1", what: "Conveyancer", amount: 1500, paid: true }, { id: "c2", what: "Loan fees", amount: 600, paid: false }] };
  const html = buyingHtml([p], 50000, "2026-11-20");
  assert.match(html, /Buying · a home/);
  assert.match(html, /1 Example St &lt;&amp;&gt;/, "a typed name is escaped");
  assert.match(html, /Settles in 30 days/);
  // The owner couldn't find where to change the name or the date: Edit, and the settlement chip, open them.
  assert.match(html, /data-buy-edit="what" aria-label="Edit 1 Example St &lt;&amp;&gt;"/);
  assert.match(html, /<button type="button" class="buy-settle-btn" data-buy-edit="settlementDate">Settles in 30 days/);
  assert.match(html, /Cash at settlement<\/span><b>\$60,600<\/b>/);
  assert.match(html, /Cash check<small>Choose a settlement account/);
  assert.match(html, /On settlement day[\s\S]*Cash to bring at settlement<\/dt><dd>\$60,600<\/dd>/);
  assert.match(html, /\$10,600 more than the \$50,000 in cash and offsets/);
  assert.match(html, /class="buy-tile is-short"/);
  // November 2026: the costs' line says paid and still to pay as the bar and the tiles do — the deposit is paid, still
  // to pay is the cash at settlement ($60,000 of the price, $600 of costs).
  assert.match(html, /Deposit and costs <small>\$61,500 paid · \$60,600 still to pay \(\$600 of it costs\)<\/small>/);
  // Each cost is a line that opens to edit it: Paid a switch, what it's for as pills (November 2026).
  assert.match(html, /<details class="buy-cost is-paid" data-buy-cost="c1">/);
  assert.match(html, /id="buy-b1-c1-paid" checked data-cost-field="paid">/);
  assert.match(html, /<div class="fsec">For the purchase <small class="bc-total">\$1,500<\/small><\/div>/);
  assert.match(html, /data-buy-cost-quick="Low deposit fee \/ LMI">\+ Low deposit fee \/ LMI<\/button>/);
  // A loan's fee added to the loan: borrowed, said under the bar, not counted as cash.
  const fin = buyingHtml([Object.assign({}, p, { costs: [{ id: "c9", what: "Low deposit fee / LMI", amount: 9000, kind: "loan", financed: true }] })], 50000, "2026-11-20");
  assert.match(fin, /Loan \$480,000 \+ \$9,000 added = <b>\$489,000<\/b> borrowed/);
  assert.match(fin, /<span class="bc-chip in">Added to the loan<\/span>/);
  assert.match(fin, /name="buy-b1-c9-with" value="loan" checked data-cost-field="paidWith"/);
  assert.doesNotMatch(fin, /id="buy-b1-c9-paid"/, "a fee added to the loan isn't ticked off as paid");
  assert.match(buyingHtml([Object.assign({}, p, { costs: [{ id: "c8", what: "Settlement fee", amount: 0, kind: "loan", tbc: true }] })], 50000, "2026-11-20"), /<b class="bc-amt">To come<\/b>[\s\S]*1 to confirm|1 to confirm[\s\S]*<b class="bc-amt">To come<\/b>/);
  assert.match(html, /data-buy-settled/);
  assert.match(html, /class="btn btn-danger btn-sm" data-buy-remove/);
  // #452: settlement line by line, and the lender's figure against the purchase's.
  assert.match(html, /<dt>− What the lender releases<small>the loan \$480,000<\/small><\/dt><dd>\$480,000<\/dd>/);
  assert.match(html, /<div class="recon-row is-total"><dt>= Cash you bring<\/dt><dd>\$60,600<\/dd>/);
  const dated = buyingHtml([{ ...p, costs:[p.costs[0], {...p.costs[1], dueDate:"2026-11-27"}] }], 50000, "2026-11-20");
  assert.match(dated, /Due 27 Nov/);
  assert.match(dated, /data-cost-field="dueDate"/);
  assert.match(dated, /Cash at settlement<\/span><b>\$60,000<\/b><small>\$600 in costs due separately/);
  assert.match(html, /Type the loan amount on the lender's letter/);
  const lender = buyingHtml([Object.assign({}, p, { grossLoan: 490000, lenderSource: "approval", costs: [{ id: "c5", what: "Settlement fee", amount: 300, kind: "loan", withheld: true }, { id: "c6", what: "Sundry charge", amount: 80 }] })], 50000, "2026-11-20");
  assert.match(lender, /The lender's formal approval says <b>\$490,000<\/b>; the loan and the fees added to it make \$480,000 — \$10,000 more from the lender/);
  assert.match(lender, /less \$300 it keeps for fees/);
  assert.match(lender, /<span class="bc-chip in">Taken from the loan<\/span>/);
  assert.match(lender, /<span class="bc-chip warn">Purchase or loan\?<\/span>/);
  assert.match(lender, /1 cost doesn't say if it's for the purchase or the loan/);
  assert.match(buyingHtml([Object.assign({}, p, { grossLoan: 480000, lenderSource: "offer" })], 50000, "2026-11-20"), /Matches the lender's loan offer: \$480,000\./);
  assert.match(buyingHtml([Object.assign({}, p, { settlementDate: "" })], null, "2026-11-20"), /Add the settlement date/);
  assert.equal(buyingHtml([], 0, "2026-11-20"), "");
  const split = buyingHtml([{ ...p, costs:[{...p.costs[1], instalments:[{id:"part",amount:300,dueDate:"2026-11-27"}]}] }], 50000, "2026-11-20");
  assert.match(split, /Instalments · \$300 due 27 Nov/);
  assert.match(split, /\$300 remaining outside these instalments/);
});

// November 2026: adding, one question at a time (components/addflow.js).
test("adding one question at a time: every question draws, typed answers escaped, the check screen goes back to each", async function(){
  const { addFlowHtml } = await import("../src/components/addflow.js");
  const { flowSteps } = await import("../src/calc/addflow.js");
  const ui = (flow, answers, step, extra) => Object.assign({ flow, answers, step, error: "", returnToCheck: false, plans: [], loans: [], anyLoan: false }, extra || {});
  const owned = { kind: "PPOR", name: "1 Example St <&>", price: "720000", bought: "2021-03-15", value: "850000", hasLoan: true, balance: "512000", rate: "6.04", repaymentType: "PI", termYears: "26", freq: "Monthly" };
  const buying = { kind: "buying", name: "2 Sample Rd", use: "IP", price: "640000", deposit: "64000", settlementDate: "2027-02-12", loanAmount: "576000", rate: "5.89", plan: "Buy a house" };
  const acct = { kind: "offset", name: "Bank One Offset", loanId: "l1", balance: "12500" };
  for(const [flow, a, extra] of [["property", owned], ["property", buying, { plans: [{ name: "Buy a house", plan: { price: 500000 } }] }], ["account", acct, { loans: [{ id: "l1", label: "Home loan — Home", sub: "$400,000 owing" }], anyLoan: true }]]){
    flowSteps(flow, a).forEach(function(step, i){
      const html = addFlowHtml(ui(flow, a, i, extra));
      assert.doesNotMatch(html, /NaN|undefined|\[object/, flow + " " + step);
      assert.match(html, /<h2 class="af-q" id="addFlowQ" tabindex="-1">/, flow + " " + step);
      assert.doesNotMatch(html, /1 Example St <&>/, "a typed name is escaped: " + step);
    });
  }
  const kind = addFlowHtml(ui("property", {}, 0));
  assert.match(kind, /<p class="af-step">1 of 5<\/p>/);
  assert.match(kind, /value="buying" data-af="kind">/);
  assert.doesNotMatch(kind, /data-af-back/, "nothing to go back to");
  // The loan's questions count on their own; the line under the figure says what it means.
  const bal = addFlowHtml(ui("property", owned, 5));
  assert.match(bal, /Its loan · 1 of 3/);
  assert.match(bal, /<input type="text" id="af-balance" class="field-control af-big af-num" data-af="balance" value="512,000" inputmode="decimal"[^>]*data-money/);
  assert.match(bal, /60% of what it&#39;s worth\./);
  const check = addFlowHtml(ui("property", owned, 8));
  assert.match(check, /data-af-goto="value"><span>Worth<\/span><b>\$850,000<\/b>/);
  assert.match(check, /data-af-goto="bought"><span>Bought<\/span><b>\$720,000 · 15 Mar 2021<\/b>/);
  assert.match(check, /1 Example St &lt;&amp;&gt;/);
  assert.match(check, />Add 1 Example St &lt;&amp;&gt;<\/button>/);
  // A purchase starts from a scenario's plan with one tap; an offset with no loan free says why it can't be chosen.
  assert.match(addFlowHtml(ui("property", buying, 3, { plans: [{ name: "Buy a house", plan: {} }] })), /data-af-chip="plan" data-af-value="Buy a house">Start from Buy a house<\/button>/);
  assert.match(addFlowHtml(ui("account", {}, 0, { anyLoan: true })), /value="offset" data-af="kind" disabled>[\s\S]*?Every loan has its offset account already/);
  assert.match(addFlowHtml(ui("account", {}, 0)), /Add a home loan first/);
  assert.match(addFlowHtml(ui("account", { kind: "credit", name: "Card" }, 2)), /What do you owe on it\?[\s\S]*>Add account<\/button>/);
  // A person, a budget line, a holding (November 2026).
  for(const [flow, a, n] of [["person", { name: "Sam <b>", amount: "90000", freq: "Yearly" }, 3], ["expense", { name: "Power", amount: "300", freq: "Quarterly" }, 3], ["holding", { symbol: "vas", units: "10", cost: "90" }, 3]]){
    for(let i = 0; i < n; i++){
      const html = addFlowHtml(ui(flow, a, i, { people: ["Alex", "Sam"], accounts: ["Bank One"], category: "Utilities" }));
      assert.doesNotMatch(html, /NaN|undefined|Sam <b>/, flow + " " + i);
    }
  }
  // An income line (December 2026): pay asks about super and sacrifice, anything else doesn't.
  const gross = { person: "Sam", incomeType: "Gross", name: "Sam's pay", amount: "120000", freq: "Yearly", superMode: "On top", sacrificeMode: "percent", sacrificeValue: "10", account: "Bank One" };
  const net = { person: "", incomeType: "Net", name: "Rent", amount: "2000", freq: "Monthly" };
  for(const [a, extra] of [[gross, { incomePeople: ["Sam", "Alex"], accounts: ["Bank One"] }], [net, { incomePeople: ["Sam"], accounts: [] }]]){
    flowSteps("income", a).forEach(function(step, i){
      const html = addFlowHtml(ui("income", a, i, extra));
      assert.doesNotMatch(html, /NaN|undefined|\[object/, "income " + step);
      assert.match(html, /<h2 class="af-q" id="addFlowQ" tabindex="-1">/, "income " + step);
    });
  }
  assert.match(addFlowHtml(ui("income", { person: "Sam" }, 0, { incomePeople: ["Sam", "Alex"] })), /Whose is it\?/);
  assert.match(addFlowHtml(ui("income", { person: "" }, 1, { incomePeople: ["Sam"] })), /value="Gross" data-af="incomeType" disabled>[\s\S]*?Pay belongs to a person/);
  assert.match(addFlowHtml(ui("income", gross, 2, { incomePeople: ["Sam"] })), /data-af-chip="name" data-af-value="Sam&#39;s pay">Sam&#39;s pay<\/button>/);
  assert.match(addFlowHtml(ui("income", gross, 3, { incomePeople: ["Sam"] })), /That&#39;s about \$10,000 a month\./);
  const incomeCheck = addFlowHtml(ui("income", gross, 8, { incomePeople: ["Sam"], accounts: ["Bank One"] }));
  assert.match(incomeCheck, /data-af-goto="super"><span>Super<\/span><b>On top<\/b>/);
  assert.match(incomeCheck, /data-af-goto="sacrifice"><span>Sacrifice<\/span><b>A percentage · 10%<\/b>/);
  assert.match(incomeCheck, />Add Sam&#39;s pay<\/button>/);
  // A loan on its own (December 2026): the property's three loan questions, counted with the rest.
  const loan = { name: "Home loan", balance: "400000", rate: "6", termYears: "30", repaymentType: "PI", freq: "Monthly" };
  const loanIp = { name: "Investment loan", balance: "400000", rate: "6", termYears: "30", repaymentType: "IO", freq: "Monthly" };
  for(const [a, extra] of [[loan, { loanProperty: { id: "p1", what: "1 Example St", kind: "PPOR" } }], [loanIp, { loanProperty: { id: "p2", what: "2 Sample Rd", kind: "IP" } }]]){
    flowSteps("loan", a).forEach(function(step, i){
      const html = addFlowHtml(ui("loan", a, i, extra));
      assert.doesNotMatch(html, /NaN|undefined|\[object/, "loan " + step);
      assert.match(html, /<h2 class="af-q" id="addFlowQ" tabindex="-1">/, "loan " + step);
    });
  }
  assert.match(addFlowHtml(ui("loan", {}, 0, { loanProperty: { id: "p1", what: "1 Example St", kind: "PPOR" } })), /<p class="af-step">1 of 4<\/p>/);
  assert.match(addFlowHtml(ui("loan", loan, 0, { loanProperty: { id: "p1", what: "1 Example St", kind: "PPOR" } })), /data-af-chip="name" data-af-value="Home loan">Home loan<\/button>/);
  assert.match(addFlowHtml(ui("loan", loanIp, 0, { loanProperty: { id: "p2", what: "2 Sample Rd", kind: "IP" } })), /data-af-chip="name" data-af-value="Investment loan">Investment loan<\/button>/);
  assert.match(addFlowHtml(ui("loan", loan, 1, { loanProperty: { id: "p1", what: "1 Example St", kind: "PPOR" } })), /<p class="af-step">2 of 4<\/p>/);
  assert.doesNotMatch(addFlowHtml(ui("loan", loan, 1, { loanProperty: { id: "p1", what: "1 Example St", kind: "PPOR" } })), /Its loan · /);
  assert.match(addFlowHtml(ui("loan", loan, 3, { loanProperty: { id: "p1", what: "1 Example St", kind: "PPOR" } })), /About \$2,398 a month\./);
  const loanCheck = addFlowHtml(ui("loan", loan, 4, { loanProperty: { id: "p1", what: "1 Example St", kind: "PPOR" } }));
  assert.match(loanCheck, /<span>On<\/span><b>1 Example St<\/b>/);
  assert.match(loanCheck, /data-af-goto="loanBalance"><span>Owing<\/span><b>\$400,000<\/b>/);
  assert.match(loanCheck, /data-af-goto="loanRate"><span>Rate<\/span><b>6%<\/b>/);
  assert.match(loanCheck, /data-af-goto="loanRepay"><span>Repayments<\/span><b>Principal &amp; interest · ≈ \$2,398\/mo · paid monthly<\/b>/);
  assert.match(loanCheck, />Add Home loan<\/button>/);
  // A property cost (December 2026): the budget line's questions, on a property, with a check screen.
  const cost = { name: "Council rates", amount: "2080", freq: "Quarterly", account: "Bank One" };
  flowSteps("cost", cost).forEach(function(step, i){
    const html = addFlowHtml(ui("cost", cost, i, { costProperty: { id: "p1", what: "1 Example St", kind: "IP" }, accounts: ["Bank One"] }));
    assert.doesNotMatch(html, /NaN|undefined|\[object/, "cost " + step);
    assert.match(html, /<h2 class="af-q" id="addFlowQ" tabindex="-1">/, "cost " + step);
  });
  assert.match(addFlowHtml(ui("cost", {}, 0, { costProperty: { id: "p1", what: "1 Example St", kind: "IP" } })), /<p class="af-step">1 of 3<\/p>/);
  assert.match(addFlowHtml(ui("cost", {}, 0, { costProperty: { id: "p1", what: "1 Example St", kind: "IP" } })), /What&#39;s it for\?/);
  assert.match(addFlowHtml(ui("cost", cost, 0, { costProperty: { id: "p1", what: "1 Example St", kind: "IP" } })), /data-af-chip="name" data-af-value="Council rates">Council rates<\/button>/);
  assert.match(addFlowHtml(ui("cost", cost, 1, { costProperty: { id: "p1", what: "1 Example St", kind: "IP" } })), /That&#39;s about \$693 a month\./);
  const costCheck = addFlowHtml(ui("cost", cost, 3, { costProperty: { id: "p1", what: "1 Example St", kind: "IP" }, accounts: ["Bank One"] }));
  assert.match(costCheck, /<span>On<\/span><b>1 Example St<\/b>/);
  assert.match(costCheck, /data-af-goto="name"><span>Name<\/span><b>Council rates<\/b>/);
  assert.match(costCheck, /data-af-goto="amountFreq"><span>Amount<\/span><b>\$2,080 quarterly<\/b>/);
  assert.match(costCheck, />Add Council rates<\/button>/);
  assert.match(addFlowHtml(ui("person", { name: "Sam" }, 1)), /What&#39;s Sam&#39;s pay, before tax\?[\s\S]*value="Yearly" checked data-af="freq"/);
  assert.match(addFlowHtml(ui("expense", {}, 0, { category: "Utilities" })), /It goes under Utilities\./);
  assert.match(addFlowHtml(ui("holding", { symbol: "vas" }, 2, { people: ["Alex", "Sam"] })), /name="af-person" value="Sam"[\s\S]*>Add VAS<\/button>/);
  assert.match(addFlowHtml(ui("property", {}, 0, { error: "Choose one to go on." })), /<p class="af-error field-error" id="addFlowError" aria-live="polite">Choose one to go on\.<\/p>/);
});

test("archived scenarios: each with when, Restore and a Delete that's a delete; none, nothing", async function(){
  const { archivedScenariosHtml } = await import("../src/components/dashboard.js");
  assert.equal(archivedScenariosHtml([]), "");
  const h = archivedScenariosHtml([{ name: "Buy a house <&>", archivedOn: "2026-11-20" }]);
  assert.match(h, /Archived scenarios/);
  assert.match(h, /Buy a house &lt;&amp;&gt;/);
  assert.match(h, /Archived 20 Nov 2026/);
  assert.match(h, /data-restore-archived="0">Restore/);
  assert.match(h, /class="btn btn-sm btn-danger" data-delete-archived="0"/);
});

test("the merge question lists each thing changed on both devices, this device's ticked", async function(){
  const { mergeDialogHtml } = await import("../src/components/syncmerge.js");
  const html = mergeDialogHtml([
    { id: "accounts/id:a1/balance", top: "accounts", row: { name: "Everyday" }, field: "balance", ours: 150, theirs: 175 },
    { id: "transactions/id:t2", top: "transactions", row: { what: "Fern Café", amount: 7 }, field: null, ours: { what: "Fern Café", amount: 7 }, theirs: undefined }
  ], "Dropbox");
  assert.match(html, /2 things/);
  assert.match(html, /Accounts · Everyday · balance/);
  assert.match(html, /value="ours" data-merge-id="accounts\/id:a1\/balance" checked/);
  assert.match(html, /Deleted/);
  assert.match(html, /data-merge-ok/);
  // The owner: one side for all of them, in one tap.
  assert.match(html, /data-merge-all="ours">Keep all from this device</);
  assert.match(html, /data-merge-all="theirs">Keep all from Dropbox</);
  assert.doesNotMatch(mergeDialogHtml([html.length && { id: "x", top: "accounts", row: { name: "A" }, field: "balance", ours: 1, theirs: 2 }], "Dropbox"), /data-merge-all/, "one choice needs no 'all'");
});

test("transfer accounts come grouped by kind, and a card paid from a loan gets a word", async function(){
  const { transferAccountOptionsHtml, transferHint } = await import("../src/components/cashflow.js");
  const accounts = [{ name: "Home loan", type: "loan" }, { name: "Home loan offset", type: "offset" }, { name: "Card A", type: "credit", autoPayFrom: "Home loan offset" }, { name: "Everyday", type: "everyday" }];
  const html = transferAccountOptionsHtml(accounts, "Home loan offset");
  assert.match(html, /<optgroup label="Everyday & savings"><option value="Everyday">/);
  assert.match(html, /<optgroup label="Offsets"><option value="Home loan offset" selected>/);
  assert.match(html, /<optgroup label="Loans"><option value="Home loan">/);
  assert.match(transferHint("Home loan", "Card A", accounts, []), /That's a loan[^]*usually paid from Home loan offset/);
  assert.match(transferHint("Everyday", "Card A", accounts, []), /direct debit from Home loan offset/);
  assert.equal(transferHint("Home loan offset", "Card A", accounts, []), "");
  assert.equal(transferHint("Everyday", "Home loan offset", accounts, []), "");
});

test("a Check's fix can ask for an amount first", async function(){
  const { healthHtml } = await import("../src/components/health.js");
  const html = healthHtml([{ id: "card-unlogged:Card A:2026-10-21", severity: "info", title: "Card A repayment on 21 Oct 2026 isn't logged", detail: "…",
    where: { page: "expenses", sub: "bills", label: "Open Bills" }, fix: { label: "Save repayment", kind: "card-log", arg: "Card A|2026-10-21", amount: 432.1, amountLabel: "Statement balance $" } }], []);
  assert.match(html, /Statement balance \$<\/span><input class="field-control" type="number"[^>]*data-hc-fix-amount value="432.1">/);
  assert.match(html, /data-hc-fix="card-log" data-hc-fix-arg="Card A\|2026-10-21">Save repayment/);
  assert.match(html, />Open Bills</);
});

test("under a person's own Income card a row doesn't repeat their name", async function(){
  const { incomeRowLabel } = await import("../src/components/income.js");
  assert.equal(incomeRowLabel({ syntheticNetFor: "Alex", what: "Alex — Net income (after tax & super)" }), "Net income (after tax & super)");
  assert.equal(incomeRowLabel({ syntheticRefundFor: "Alex", person: "Alex", what: "Alex — Tax refund (rental loss)" }), "Tax refund (rental loss)");
  assert.equal(incomeRowLabel({ person: "Alex", what: "Salary" }), "Salary");
  assert.equal(incomeRowLabel({ what: "Sam — gift" }), "Sam — gift", "household rows keep theirs");
});

test("the budget plan's money in shows pay that ends with its end date", async function(){
  const { budgetPlanHtml } = await import("../src/components/cashflow.js");
  const html = budgetPlanHtml({ income: [{ label: "Net income", monthly: 5000 }, { label: "Site allowance (after tax) — until 31 Dec 2026", monthly: 210 }], groups: [{ label: "Needs", monthly: 3000 }], net: 2210 });
  assert.match(html, /Site allowance \(after tax\) — until 31 Dec 2026/);
});

test("the budget plan shows tax to pay at lodgement as money out of the year", async function(){
  const { budgetPlanHtml } = await import("../src/components/cashflow.js");
  const html = budgetPlanHtml({ income: [{ label: "Net income", monthly: 5000 }, { label: "Alex — tax to pay at lodgement", monthly: -100, oneOff: true }], groups: [{ label: "Needs", monthly: 3000 }] });
  assert.match(html, /tax to pay at lodgement<\/span><b>−\$100/);
});

// Item 247: Net savings → "How it's worked out", and the Budget's investment loan repayments.
test("the savings breakdown lists each line, a normal month, then the year's average, and where to change them", async function(){
  const { savingsBreakdownHtml } = await import("../src/components/dashboard.js");
  const html = savingsBreakdownHtml({
    income: [{ label: "Alex — net income", monthly: 9000, go: "income" }, { label: "1 Example St — Rent", monthly: 2000, go: "property" }, { label: "Sam — bonus (after tax)", monthly: 500, oneOff: true, go: "income" }],
    out: [{ label: "Everyday spending", monthly: 4000, go: "budget" }, { label: "1 Example St — loan repayments", monthly: 3000, go: "property" }],
    regular: 4000, oneOffMonthly: 500, average: 4500
  }, "Renting <today>");
  assert.match(html, /1 Example St — loan repayments<\/span><b>−\$3,000/);
  assert.match(html, /Left over in a normal month<\/span><b><\/b><em class="pos">\$4,000/);
  assert.match(html, /Left over a month across the year<\/span><b><\/b><em class="pos">\$4,500/);
  assert.match(html, /data-adv-go="properties"/);
  assert.match(html, /Renting &lt;today&gt;/, "the scenario's name is escaped");
  // Item 256: a P&I loan paying down slower is said under the lines, not taken out of them.
  const withNotes = savingsBreakdownHtml({ income: [], out: [], regular: 0, oneOffMonthly: 0, average: 0, notes: ["Loan A pays down about $9,000 a year slower <b>"] }, "Buy");
  assert.match(withNotes, /<ul class="savings-why-notes"><li>Loan A pays down about \$9,000 a year slower &lt;b&gt;<\/li><\/ul>/);
});
test("the Budget lists each investment loan's repayment, read-only, with the group's total", async function(){
  const { propertyLoansGroupHtml } = await import("../src/components/expenses-bills.js");
  assert.equal(propertyLoansGroupHtml([]), "");
  const html = propertyLoansGroupHtml([
    { property: { what: "1 Example St" }, loan: { what: "Loan <A>" }, monthly: 2500 },
    { property: { what: "1 Example St" }, loan: {}, monthly: 500 }
  ]);
  // The follow-up review: where the figures come from is said once, under the group's name, not on every row.
  assert.match(html, /Investment loan repayments<small class="m-card-sub">worked out from each loan — edit in Accounts → Property<\/small><\/div><div class="m-card-total">\$3,000/);
  assert.equal((html.match(/worked out from/g) || []).length, 1);
  assert.match(html, /Loan &lt;A&gt;/);
  assert.match(html, /1 Example St — loan/);
  assert.doesNotMatch(html, /data-section=|data-del/, "nothing to edit or delete");
});

// Items 249, 252, 253: the cash rate panel and the scenario card's sturdiness lines, on an empty household.
test("the cash rate panel and a card's rate-rise and break-even lines build on an empty household", async function(){
  const { cashRatePanelHtml, cashRateFormHtml } = await import("../src/components/cashrate.js");
  const { scenarioSturdinessHtml } = await import("../src/components/dashboard.js");
  const { scenarioTotals, currentScenario } = await import("../src/calc/engine.js");
  assert.equal(cashRatePanelHtml({ cashRate: null, properties: [] }), "");
  assert.equal(cashRateFormHtml({ cashRate: null, properties: [] }, "2026-11-05"), "");
  assert.match(cashRateFormHtml({ cashRate: { rate: 4.85, effective: "2026-11-04", previous: 4.6, change: 0.25, seen: null }, properties: [] }, "2026-11-05"), /no loans to record it on[\s\S]*data-cr-dismiss>OK/);
  const sc = currentScenario();
  assert.equal(typeof scenarioSturdinessHtml(sc, scenarioTotals(sc)), "string");
});

test("take-home a little over by an after-tax payment says so", async function(){
  const { afterTaxInPay } = await import("../src/components/received.js");
  var keep = state.income;
  try {
    state.income = [{ id: "p1", what: "Phone reimbursement", person: "Alex", incomeType: "Net", amount: 30, freq: "Monthly" }];
    assert.equal(afterTaxInPay("Alex", 28.4).what, "Phone reimbursement");
    assert.equal(afterTaxInPay("Alex", 120), null);
    assert.equal(afterTaxInPay("Sam", 28.4), null);
  } finally { state.income = keep; }
});

test("the tax breakdown reconciles rounded gross pay and shows the taxable income floor", async function(){
  const { personBreakdownHtml } = await import("../src/components/income.js");
  const { setDeductibleItemsProvider } = await import("../src/calc/tax.js");
  const keep = {income:state.income, assets:state.assets, properties:state.properties, tax:state.tax};
  try {
    state.income = [
      {what:"Pay", person:"Sam", incomeType:"Gross", amount:1000.004, freq:"Yearly", superMode:"N/A"},
      {what:"Allowance <A>", person:"Sam", incomeType:"Gross", amount:500.004, freq:"Yearly", superMode:"N/A"}
    ];
    state.assets = [{category:"Shares", quantity:100, dividendPerUnit:0.7, frankedPct:100, person:"Sam"}];
    state.properties = [];
    state.tax = {...keep.tax, settings:{}};
    setDeductibleItemsProvider(() => [{what:"Tools", amount:1700, freq:"Yearly", deductible:true, deductiblePct:100}]);
    const html = personBreakdownHtml("Sam");
    assert.match(html, /Pay \$1,000\.00 \+ Allowance &lt;A&gt; \$500\.00 \+\$0\.01 rounding = <b>\$1,500\.01/);
    assert.match(html, /Personal deductions<\/span><span class="rb-value">−\$1,700\.00/);
    assert.match(html, /Dividends incl\. franking credits<\/span><span class="rb-value">\+\$100\.00/);
    assert.match(html, /Adjustment to \$0 minimum<\/span><span class="rb-value">\+\$99\.99/);
    assert.match(html, /Taxable income<\/span><span class="rb-value">\$0\.00/);
  } finally {
    setDeductibleItemsProvider(null);
    Object.assign(state, keep);
  }
});

test("pay that stops says what take-home drops by, on its own row", async function(){
  const { endingNoteHtml } = await import("../src/components/income.js");
  var keep = state.income;
  try {
    state.income = [{ id: "a1", what: "Site allowance", person: "Alex", incomeType: "Gross", amount: 400, freq: "Monthly", endDate: "2026-12-31" },
      { syntheticEndingFor: "a1", computed: true, incomeType: "Net", person: "Alex", amount: -210.4, freq: "Monthly", startDate: "2027-01-01" }];
    assert.match(endingNoteHtml(state.income[0]), /Take-home −\$210\/mo after tax from then/);
    assert.equal(endingNoteHtml({ id: "x", endDate: "2026-12-31" }), "");
  } finally { state.income = keep; }
});

test("the take-home row shows the payslip's net pay, with after-tax payments into the same account", async function(){
  const { payslipNetLine } = await import("../src/components/income.js");
  var keep = state.income;
  try {
    state.income = [{ id: "s1", what: "Salary", person: "Alex", incomeType: "Gross", amount: 7000, freq: "Monthly", account: "Bank One" },
      { id: "p1", what: "Phone reimbursement", person: "Alex", incomeType: "Net", amount: 30, freq: "Monthly", account: "Bank One" },
      { id: "o1", what: "Side work", person: "Alex", incomeType: "Net", amount: 200, freq: "Monthly", account: "Other bank" },
      { syntheticNetFor: "Alex", computed: true, incomeType: "Net", amount: 5300.4, freq: "Monthly" }];
    assert.equal(payslipNetLine(state.income[3]), "Net pay on the payslip: $5,330/mo, with Phone reimbursement");
    // v3.152.1: in the period Income is shown in.
    const { setIncomeShowAs } = await import("../src/components/income.js");
    setIncomeShowAs("week");
    try { assert.equal(payslipNetLine(state.income[3]), "Net pay on the payslip: $1,230/wk, with Phone reimbursement"); } finally { setIncomeShowAs("month"); }
    assert.equal(payslipNetLine(state.income[0]), "");
  } finally { state.income = keep; }
});

test("a Gross row shows what it comes to after tax under its gross figure; the take-home sits under the rows", async function(){
  const { afterTaxHtml, takeHomeLineHtml, resetAfterTaxCache } = await import("../src/components/income.js");
  const { recalcComputedItems } = await import("../src/calc/engine.js");
  var keep = { income: state.income, properties: state.properties };
  try {
    state.properties = [];
    state.income = [{ id: "s1", what: "Salary", person: "Alex", incomeType: "Gross", amount: 7000, freq: "Monthly", superMode: "On top", sacrificeMode: "none", sacrificeValue: 0, account: "Bank One" },
      { id: "b1", what: "Bonus", person: "Alex", incomeType: "Gross", amount: 6000, freq: "Yearly", irregular: true, dueMonth: 9, superMode: "On top", sacrificeMode: "none", sacrificeValue: 0 }];
    recalcComputedItems(); resetAfterTaxCache();
    assert.match(afterTaxHtml(state.income[0]), /class="m-row-after">\$[\d,]+\/mo after tax</);
    assert.match(afterTaxHtml(state.income[1]), /after tax<br>\(\$[\d,]+ in Sep\)/);
    assert.match(takeHomeLineHtml("Alex"), /Take-home pay[^]*\$[\d,]+\.\d\d\/mo/);
  } finally { Object.assign(state, keep); recalcComputedItems(); }
});

test("take-home logged as the same round figure most months is pointed out", async function(){
  const { roundTakeHome } = await import("../src/components/received.js");
  var keep = state.incomeLog;
  try {
    state.incomeLog = [["2026-07-14", 6000], ["2026-08-13", 6000], ["2026-09-17", 6300], ["2026-10-15", 6000]].map(function(x, i){ return { id: "r" + i, target: "net:Sam", date: x[0], amount: x[1] }; });
    assert.equal(roundTakeHome("Sam"), 6000);
    state.incomeLog[3].amount = 6012.40;
    assert.equal(roundTakeHome("Sam"), null, "an exact figure is a payslip's");
  } finally { state.incomeLog = keep; }
});

test("What this household has: three choices per part, and Net worth's way back in (item 191)", async function(){
  const { partsSettingsHtml, hiddenPartsLineHtml } = await import("../src/components/parts.js");
  var renter = { properties: [], assets: [], parts: {} };
  var html = partsSettingsHtml(renter);
  assert.equal((html.match(/data-part-set="property"/g) || []).length, 3);
  assert.match(html, /Right now: no — none added yet/);
  assert.match(partsSettingsHtml({ properties: [], assets: [], parts: { shares: "on" } }), /data-part-set="shares" data-part-value="on" aria-pressed="true"/);
  var line = hiddenPartsLineHtml(renter);
  assert.match(line, /data-part-show="property"/);
  assert.match(line, /data-part-show="shares"/);
  assert.equal(hiddenPartsLineHtml({ properties: [{ id: "p" }], assets: [{ category: "Shares" }], parts: {} }), "", "nothing hidden, nothing to say");
});

test("Your first month: the month's three figures and one next step (item 192)", async function(){
  const { firstMonthHtml } = await import("../src/components/dashboard.js");
  const { setupProgress } = await import("../src/lib/setup.js");
  var st = { income: [], shared: [], assets: [], properties: [], transactions: [], scenarios: ["Renting"], activeScenario: "Renting", home: { Renting: [] } };
  var html = firstMonthHtml(st, setupProgress(st), true);
  assert.match(html, /Your first month/);
  assert.match(html, /step 1 of 4/);
  assert.match(html, /data-setup-go="expenses" data-setup-sub="income"/);
  assert.equal((html.match(/data-setup-go=/g) || []).length, 1, "one next step, not a list");
  assert.match(html, /Look around with sample data/);
});

test("the quick tour: every step draws, and the last lists the first-month steps (#339)", async function(){
  const { TOUR_STEPS } = await import("../src/lib/tour.js");
  const { tourStepHtml, tourShellHtml, tourOfferHtml } = await import("../src/components/tour.js");
  const { setupSteps } = await import("../src/lib/setup.js");
  var steps = setupSteps({ income: [{ id: "i1" }], assets: [], properties: [], transactions: [] }, {});
  TOUR_STEPS.forEach(function(step, i){
    var html = tourStepHtml(step, i, TOUR_STEPS.length, steps);
    assert.match(html, new RegExp("Step " + (i + 1) + " of " + TOUR_STEPS.length));
    assert.doesNotMatch(html, /undefined|NaN/);
    assert.equal((html.match(/data-tour-go=/g) || []).length, step.checklist ? steps.length : 0);
  });
  assert.match(tourShellHtml(), /role="dialog"/);
  assert.match(tourOfferHtml(), /Start tour/);
});

test("the review queue: one card, keep and change, then the rule question (item 193)", async function(){
  const { txReviewHtml, txReview, reviewBannerHtml } = await import("../src/components/reviewqueue.js");
  var keep = state.transactions;
  try {
    state.transactions = [{ id: "t1", date: "2026-09-04", what: "FERN CAFE EXAMPLE TOWN", amount: 18.5, category: "Eating out", reviewed: false }];
    txReview.open = true; txReview.mode = "card"; txReview.choice = null;
    var html = txReviewHtml();
    assert.match(html, /1 to go/);
    assert.match(html, /data-txr-keep/);
    assert.match(html, /data-txr-change/);
    assert.match(html, /Counts against<\/span> Eating out/);
    txReview.mode = "change";
    assert.match(txReviewHtml(), /data-txr-line/);
    txReview.mode = "rule"; txReview.choice = { linkedExpenseId: null, category: "Eating out" };
    assert.match(txReviewHtml(), /Always file <b>/);
    assert.match(reviewBannerHtml(), /1<\/b> new transaction to review/);
    state.transactions = [];
    txReview.mode = "card";
    assert.match(txReviewHtml(), /All reviewed/);
    assert.equal(reviewBannerHtml(), "");
  } finally { state.transactions = keep; txReview.open = false; txReview.mode = "card"; txReview.choice = null; }
});

test("Budget grouped Flexible: three totals, what's left, a Roll over per category (item 194)", async function(){
  const { flexSummaryHtml } = await import("../src/components/expenses-categories.js");
  var keep = { shared: state.shared, transactions: state.transactions, rollover: state.rollover };
  try {
    state.shared = [{ id: "g", what: "Groceries", category: "Groceries", classification: "Needs", freq: "Weekly", amount: 150 },
      { id: "r", what: "Electricity", category: "Utilities", classification: "Needs", freq: "Monthly", amount: 160 }];
    state.transactions = []; state.rollover = {};
    var html = flexSummaryHtml();
    assert.match(html, /Fixed bills/);
    assert.match(html, /Non-monthly/);
    assert.match(html, /data-rollover="Groceries"/);
    assert.match(html, / left<\/b>/);
  } finally { state.shared = keep.shared; state.transactions = keep.transactions; state.rollover = keep.rollover; }
});

test("weekCardHtml draws the week, its biggest entries and the notice", async function(){
  var { weekCardHtml } = await import("../src/components/home.js");
  var html = weekCardHtml("2026-10-28", { start: "2026-10-19", end: "2026-10-25", back: 0, spent: 386.5, count: 4, usual: 250, vsUsual: 136.5,
    biggest: [{ date: "2026-10-25", amount: 310, what: "Peak Fitness" }],
    notice: { title: "Something to look at", go: { page: "plan" } } });
  assert.match(html, /data-home-card="week"/);
  assert.match(html, /\$387/);
  assert.match(html, /\$137 more than your usual week/);
  assert.match(html, /Peak Fitness/);
  assert.match(html, /Something to look at/);
  assert.doesNotMatch(html, /undefined|NaN/);
});

test("viewsBarHtml and the filter panel draw saved views, the new filters and their chips", async function(){
  var cf = await import("../src/components/cashflow.js");
  var was = state.txViews, wasTrips = state.trips;
  state.txViews = [{ id: "v1", name: "Cafes", filter: { category: "Eating out" } }];
  state.trips = [{ id: "t1", name: "Coast", from: "2026-10-02", to: "2026-10-06" }];
  cf.resetTxFilters();
  cf.txFilters.category = "Eating out";
  var bar = cf.viewsBarHtml();
  assert.match(bar, /data-cf-view="v1"[^>]*>Cafes/);
  assert.match(bar, /class="cf-view active"/);
  assert.match(bar, /data-cf-view-del="v1"/);
  cf.txFilters.min = "20"; cf.txFilters.trip = "t1";
  assert.match(cf.viewsBarHtml(), /data-cf-view-save/);
  var html = cf.filterBarHtml([], []);
  assert.match(html, /At least <b>\$20/);
  assert.match(html, /aria-label="Remove filter Event budget: Coast"[^>]*><svg[\s\S]*?<b>Coast/);
  cf.txFilterPanel.open = true;
  html = cf.filterBarHtml([], []);
  assert.match(html, /data-cf-filter="min"/);
  assert.match(html, /data-cf-filter="from"/);
  assert.match(html, /data-cf-filter="trip"/);
  assert.doesNotMatch(html, /undefined|NaN/);
  cf.txFilterPanel.open = false; cf.resetTxFilters();
  state.txViews = was; state.trips = wasTrips;
});

test("the bank import help names OFX, QFX and QIF and says where each bank keeps its export", async function(){
  var { bankImportHelpHtml, EXPORT_STEPS } = await import("../src/components/bank-import.js");
  var html = bankImportHelpHtml();
  assert.match(html, /OFX<\/b>, <b>QFX<\/b> and <b>QIF/);
  assert.match(html, /Where's the export\?/);
  EXPORT_STEPS.forEach(function(b){ assert.ok(html.indexOf(b.bank.replace(/&/g, "&amp;")) !== -1, b.bank); });
  assert.doesNotMatch(html, /undefined|NaN/);
});

test("bank review draws an unselected receipt choice and escapes the filename", async () => {
  const { clearBankImport, startBankImport, renderBankImportPanel } = await import("../src/components/bank-import.js");
  const panel = {};
  const original = globalThis.document;
  const { receiptInbox, transactions } = state;
  try{
    globalThis.document = { getElementById:id => id === "bankImportPanel" ? panel : null };
    const ref = { id:"lunch", name:"Lunch <example>.png", added:"2026-11-03" };
    state.receiptInbox = [{ id:ref.id, name:ref.name, receipts:[ref], merchant:"Creekside Bistro", date:"2026-11-03", amount:48 }];
    state.transactions = [];
    startBankImport("Date,Description,Debit\n2026-11-03,Creekside Bistro,48", "Sample statement.csv");
    renderBankImportPanel();
    assert.match(panel.innerHTML, /Lunch &lt;example&gt;\.png/);
    assert.match(panel.innerHTML, /data-bank-receipt-use="lunch"/);
    assert.doesNotMatch(panel.innerHTML, /Will attach on import/);
  }finally{
    clearBankImport();
    globalThis.document = original;
    Object.assign(state, { receiptInbox, transactions });
  }
});

test("Needs filing offers reading beside the existing photo and PDF receipt controls", async () => {
  const { receiptReviewHtml } = await import("../src/components/receipts.js");
  const row = { id:"sample", name:"Example <receipt>.pdf", receipts:[{ name:"sample.PDF", type:"application/octet-stream" }] };
  const pdf = receiptReviewHtml(row);
  assert.match(pdf, /data-receipt-read>Read details/);
  assert.match(pdf, /role="status" data-receipt-read-status/);
  assert.match(pdf, /Example &lt;receipt&gt;\.pdf/);
  assert.match(pdf, /data-receipt-save-details/);
  assert.match(pdf, /type="button"[^>]*data-receipt-log>Log spend from receipt/);
  assert.doesNotMatch(pdf, /data-receipt-create-cost/);
  assert.match(receiptReviewHtml(row,true), /data-receipt-create-cost>Create purchase cost from invoice/);
  assert.match(receiptReviewHtml({ ...row, name:"photo.png", receipts:[{ name:"photo.png", type:"image/png" }] }), /data-receipt-read>Read details/);
});

test("receipts: the attach control and Tax → Documents' deductions draw", async function(){
  var rc = await import("../src/components/receipts.js");
  var html = rc.receiptsFieldHtml("tx:t1", [{ id: "rc1", name: "drill.jpg", size: 120000 }]);
  assert.match(html, /data-rc-open="rc1"/);
  assert.match(html, /data-rc-del="rc1"[^>]*data-rc-owner="tx:t1"/);
  assert.match(html, /class="btn btn-danger btn-sm rc-del"/);
  assert.match(html, /Add another/);
  assert.match(rc.receiptsFieldHtml("line:l1", []), /Attach a receipt/);
  var was = { t: state.transactions, s: state.shared, ty: state.taxYears };
  state.shared = [{ id: "l1", what: "Work tools", deductible: true, deductiblePerson: "Alex" }];
  state.transactions = [{ id: "t1", date: "2026-08-04", amount: 129, what: "Fern Hardware", linkedExpenseId: "l1" }];
  state.taxYears = {};
  var d = rc.deductionReceiptsHtml(2026, state.shared);
  assert.match(d, /Deductions and their receipts/);
  assert.match(d, /0 of 1/);
  assert.match(d, /No receipt/);
  assert.match(d, /data-rc-add="tx:t1"/);
  assert.doesNotMatch(d, /undefined|NaN/);
  state.transactions = was.t; state.shared = was.s; state.taxYears = was.ty;
});

test("activityHtml draws whose device it is and the changes with their undo", async function(){
  var { activityHtml } = await import("../src/components/activity.js");
  var list = [
    { id: "e1", at: "2026-10-30T09:00:00.000Z", by: "Alex", device: "devA", section: "Budget", what: "Groceries: amount 600 → 650", undo: { op: "fields" } },
    { id: "e2", at: "2026-10-29T09:00:00.000Z", by: "", device: "devB", section: "Spending", what: "Added 30 rows", detail: "Row 0, Row 1, Row 2…" }
  ];
  var html = activityHtml(list, { device: "devB", name: "Sam", people: ["Alex", "Sam"], today: "2026-10-30" });
  assert.match(html, /value="Sam"/);
  assert.match(html, /Today/);
  assert.match(html, /Yesterday/);
  assert.match(html, /Budget · Alex/);
  assert.match(html, /Spending · This device/);
  assert.match(html, /data-act-undo="e1"/);
  assert.doesNotMatch(html, /data-act-undo="e2"/);
  assert.match(activityHtml([], { name: "", people: [] }), /No changes logged yet/);
  assert.doesNotMatch(html, /undefined|NaN/);
});

test("a scenario's changes and today's block draw", async function(){
  var sc = await import("../src/components/scenariochanges.js");
  var was = { shared: state.shared, income: state.income, ch: state.scenarioChanges };
  state.shared = [{ id: "g", what: "Groceries", amount: 260, freq: "Weekly" }, { id: "r", what: "Rent", amount: 620, freq: "Weekly", homeCost: true }];
  state.income = [{ id: "p", what: "Salary", amount: 90000, freq: "Yearly", incomeType: "Gross" }];
  state.scenarioChanges = { Move: [{ id: "c1", kind: "amount", rowId: "g", amount: 300 }, { id: "c2", kind: "amount", rowId: "gone", amount: 5 }] };
  var html = sc.scenarioChangesHtml("Move");
  assert.match(html, /Groceries/);
  assert.match(html, /today \$260\.00 weekly/);
  assert.match(html, /data-sc-amount="c1"/);
  assert.match(html, /has since been deleted/);
  assert.match(html, /<optgroup label="Income">/);
  assert.match(sc.todaysHomeHtml(), /Rent \$2,687\/mo/);
  assert.doesNotMatch(html, /undefined|NaN/);
  state.shared = was.shared; state.income = was.income; state.scenarioChanges = was.ch;
});

test("a scenario's changes list draws each kind, and an open investment property shows its figures", async function(){
  var sc = await import("../src/components/scenariochanges.js");
  var was = { shared: state.shared, income: state.income, ch: state.scenarioChanges, props: state.properties };
  state.shared = [{ id: "g", what: "Groceries", amount: 260, freq: "Weekly" }];
  state.income = [{ id: "p", what: "Salary", person: "Alex", amount: 100000, freq: "Yearly", incomeType: "Gross" }];
  state.properties = [{ id: "pr1", what: "1 Example St", kind: "IP", value: 500000, income: [], expenses: [], loans: [] }];
  state.scenarioChanges = { Rentvest: [{ id: "r", kind: "rent", what: "Rent", amount: 780, freq: "Weekly", fromYear: 0 },
    { id: "i", kind: "ip", what: "Unit", price: 600000, depositPct: 20, rate: 6, termYears: 30, repaymentType: "IO", state: "NSW", rentWeekly: 600, vacancyWeeks: 2, mgmtPct: 7, costsYearly: 4000, depreciationYearly: 5000, growthPct: "", owner: "", fromYear: 0 },
    { id: "s", kind: "sell", propertyId: "pr1", fromYear: 2, sellingCostsPct: 2.5 }, { id: "c", kind: "cost", what: "Childcare", amount: 900, freq: "Monthly", fromYear: 1 }] };
  sc.changeOpen.i = true;
  var html = sc.scenarioChangesHtml("Rentvest");
  assert.match(html, /Rent \$780 weekly/);
  assert.match(html, /Unit: \$600,000 in NSW/);
  assert.match(html, /Sell 1 Example St in year 3/);
  assert.match(html, /Childcare: \$900 monthly · from year 2/);
  assert.match(html, /Cash at settlement/);
  // v3.193.0: grouped, with hints; the rarer fields folded.
  assert.match(html, /<legend>Price and loan<\/legend>/);
  assert.match(html, /<legend>Rent<\/legend>/);
  assert.match(html, /scf-more/);
  assert.match(html, /gross yield/);
  assert.match(html, /data-sc-addsheet=/); // v3.190.0: one "+ Add a change", a sheet of the kinds
  assert.doesNotMatch(html, /undefined|NaN/);
  delete sc.changeOpen.i;
  state.shared = was.shared; state.income = was.income; state.scenarioChanges = was.ch; state.properties = was.props;
});

test("the 'What are you weighing?' sheet draws its choices and a choice's questions", async function(){
  var m = await import("../src/components/scenariotemplates.js");
  m.startQ.open = true; m.startQ.key = null;
  var ctx = { renting: true, properties: [], state: "NSW" };
  var html = m.startSheetHtml(ctx);
  assert.match(html, /What are you weighing\?/);
  assert.match(html, /data-sq-pick="rentvest"/);
  assert.match(html, /data-sq-pick="payDown" disabled/);
  m.startQ.key = "rentvest";
  html = m.startSheetHtml(ctx);
  assert.match(html, /Rent it would earn a week/);
  assert.match(html, /data-sq-make/);
  assert.doesNotMatch(html, /undefined|NaN/);
  m.startQ.open = false; m.startQ.key = null;
});

test("compareHtml draws a column per scenario and the verdicts", async function(){
  var { compareHtml } = await import("../src/components/compare.js");
  var mk = function(name, base, extra){ return Object.assign({ scenario: name, isBaseline: base, upfront: 0, available: 50000, short: 0, monthBeforeTax: 3000, monthAfterTax: 3000, monthUnderStress: 2500, lowestCash: 40000,
    netWorth: [{ year: 5, value: 500000, vsBase: 0 }, { year: 10, value: 900000, vsBase: 0 }, { year: 20, value: 2000000, vsBase: 0 }], aheadFrom: null, verdict: "v" }, extra || {}); };
  var html = compareHtml([mk("Today", true), mk("Rentvest", false, { upfront: 150000, short: 100000, aheadFrom: 7, verdict: "Ahead of staying put from year 7 — but needs $100,000 more." })]);
  assert.match(html, /Today \(as we are\)/);
  assert.match(html, /\$100,000 short/);
  assert.match(html, /From year 7/);
  assert.match(html, /<b>Rentvest<\/b> Ahead of staying put/);
  assert.doesNotMatch(html, /undefined|NaN/);
  // v3.184.0: the odds row waits to be filled in; a bad start shows its year-10 figure.
  var { oddsCellHtml } = await import("../src/components/compare.js");
  var h2 = compareHtml([mk("Today", true), mk("Rentvest", false, { badStart: { netWorth10: 700000, vsUsual: -200000, lowestCash: -5000 } })]);
  assert.match(h2, /data-odds="Rentvest"/);
  assert.match(h2, /cash runs out/);
  assert.match(oddsCellHtml({ ofTen: 7, lasted: 42, runs: 60 }), /7 in 10.*3 in 10 run out/);
  var h3 = compareHtml([mk("Today", true), mk("Buy", false, { lender: { ok: false, surplus: -420, assessedMonthly: 5100 } })]);
  assert.match(h3, /Does not pass.*\$420 a month short/);
  assert.doesNotMatch(h2, /undefined|NaN/);
});

test("the Make it real sheet lists what it will do and what it leaves", async function(){
  var m = await import("../src/components/makereal.js");
  var st = { scenarios: ["Today", "Move"], baselineScenario: "Today", shared: [{ id: "h", what: "Rent", amount: 500, freq: "Weekly", homeCost: true }], income: [], properties: [],
    purchase: {}, invest: {}, home: {}, scenarioChanges: { Move: [{ id: "a", kind: "rent", what: "Rent", amount: 650, freq: "Weekly", fromYear: 0 }, { id: "b", kind: "extra", propertyId: "", amount: 100, freq: "Monthly", fromYear: 0 }] } };
  m.mrQ.name = "Move";
  var html = m.makeRealSheetHtml(st, "2026-11-02");
  assert.match(html, /Make &quot;Move&quot; real|Make "Move" real/);
  assert.match(html, /\$650 weekly/);
  assert.match(html, /Extra loan repayments/);
  assert.match(html, /data-mr-apply/);
  assert.match(m.makeRealButtonHtml("Move"), /data-make-real="Move"/);
  assert.doesNotMatch(html, /undefined|NaN/);
  m.mrQ.name = null;
});

test("the what-if strip draws its sliders, and Keep this only once one has moved", async function(){
  var m = await import("../src/components/whatif.js");
  var was = { fire: state.fire };
  state.fire = Object.assign({}, state.fire, { planningAges: { "": 41 }, scenarioAgePerson: "" });
  m.resetWhatIf();
  var html = m.whatIfStripHtml();
  assert.match(html, /data-wi="retireAge"/);
  assert.match(html, /data-wi="extraMonthly"/);
  assert.match(html, /Keep working/);
  assert.match(html, /data-wi-keep disabled/);
  m.whatIfValues().extraMonthly = 250;
  assert.doesNotMatch(m.whatIfStripHtml(), /data-wi-keep disabled/);
  assert.doesNotMatch(html, /undefined|NaN/);
  m.resetWhatIf(); state.fire = was.fire;
});

test("against the market, the target mix and distributions ahead draw from invented holdings", async function(){
  var m = await import("../src/components/investreturn.js");
  var was = { assets: state.assets, targetMix: state.targetMix };
  state.assets = [
    { category: "Shares", market: "ASX", what: "Fern Index Fund", symbol: "FRN", quantity: 21, price: 110, amount: 2310,
      lots: [{ date: "2021-01-01", units: 10, price: 100 }, { date: "2022-01-01", units: 11, price: 100 }],
      payouts: [{ date: "2026-01-10", cash: 60 }], history: [{ date: "2021-01-01", value: 1000 }, { date: "2022-01-01", value: 2100 }] },
    { category: "Cash", what: "Bank One saver", amount: 5000 }
  ];
  state.targetMix = { "Australian shares": 70, "Cash": 30 };
  m.bench.status = "ready";
  m.bench.series = { asx200: [{ date: "2021-01-01", close: 50 }, { date: "2022-01-01", close: 55 }, { date: "2026-10-01", close: 80 }], sp500: [] };
  var html = m.benchmarkCardHtml("2026-10-31");
  assert.match(html, /would be worth/);
  assert.match(html, /data-bench="sp500"/);
  assert.ok(m.benchmarkChartSeries("2026-10-31").series.length === 2);
  var mix = m.targetMixCardHtml();
  assert.match(mix, /data-mix-target="Australian shares"/);
  assert.match(mix, /goes to/);
  assert.match(m.distributionsAheadCardHtml("2026-10-31"), /Jan 2027/);
  [html, mix].forEach(function(h){ assert.doesNotMatch(h, /undefined|NaN/); });
  m.bench.status = "idle"; m.bench.series = {};
  state.assets = was.assets; state.targetMix = was.targetMix;
});

test("the Subscriptions card lists repeating charges, a rise, a stopped one and the cancel-by field", async function(){
  var m = await import("../src/components/subscriptions.js");
  var t = [];
  ["2026-06-03", "2026-07-03", "2026-08-03", "2026-09-03", "2026-10-03"].forEach(function(d, i){ t.push({ date: d, what: "STREAMFLIX PTY LTD", amount: i < 3 ? 16.99 : 18.99 }); });
  ["2026-03-12", "2026-04-12", "2026-05-12"].forEach(function(d){ t.push({ date: d, what: "Bank One Cloud Storage", amount: 4.49 }); });
  var html = m.subscriptionsHtml("2026-10-20", { transactions: t, subscriptionNotes: {} });
  assert.match(html, /data-sub-cancel=/);
  assert.match(html, /Up from \$16\.99/);
  assert.match(html, /Stopped — last charged/);
  assert.doesNotMatch(html, /undefined|NaN/);
  assert.match(m.subscriptionsHtml("2026-10-20", { transactions: [], subscriptionNotes: {} }), /Nothing charges on a steady rhythm/);
});

test("an everyday account's next 90 days, and Home's card when it nears its buffer", async function(){
  var m = await import("../src/components/dailyforecast.js");
  var was = { assets: state.assets, accounts: state.accounts, transactions: state.transactions, incomeLog: state.incomeLog, shared: state.shared };
  state.assets = [{ id: "c1", what: "Bank One Everyday", category: "Cash", amount: 900, history: [{ date: "2026-10-30", value: 900 }] }];
  state.accounts = [{ id: "a1", name: "Bank One Everyday", type: "everyday", link: "asset:c1", buffer: 2000 }];
  state.transactions = [{ date: "2026-10-20", what: "Fern Café", amount: 90, account: "Bank One Everyday" }];
  state.incomeLog = []; state.shared = [];
  var html = m.balanceForecastHtml(state.accounts[0], "2026-10-31");
  assert.match(html, /Under your \$2,000 buffer <b>now<\/b>/);
  assert.match(html, /data-acct-buffer="a1"/);
  assert.match(m.lowBalanceCardHtml("2026-10-31"), /data-home-card="lowbal"/);
  assert.doesNotMatch(html, /undefined|NaN/);
  state.accounts[0].buffer = "";
  assert.equal(m.lowBalanceCardHtml("2026-10-31"), "");
  Object.assign(state, was);
});

test("a scenario's own page: its head with Save and Cancel, and the draft's figures against today", async function(){
  var m = await import("../src/components/scenarios.js");
  var d = await import("../src/calc/scenariodraft.js");
  var was = { scenarios: state.scenarios, purchase: state.purchase, invest: state.invest, home: state.home, ch: state.scenarioChanges, base: state.baselineScenario };
  state.scenarios = ["Today", "Move"]; state.baselineScenario = "Today";
  state.purchase = { Today: { enabled: false }, Move: { enabled: false } }; state.invest = { Today: { enabled: false }, Move: { enabled: false } };
  state.home = { Today: [], Move: [] }; state.scenarioChanges = { Move: [{ id: "c1", kind: "rent", what: "Rent", amount: 650, freq: "Weekly", fromYear: 0 }] };
  m.editing.name = "Move"; m.editing.key = d.openDraft("Move");
  var head = m.scenarioEditorHeadHtml();
  assert.match(head, /data-sc-save disabled/);
  assert.match(head, /No changes yet/);
  state.scenarioChanges[m.editing.key][0].amount = 700;
  assert.match(m.scenarioEditorHeadHtml(), /Unsaved changes/);
  var sum = m.scenarioEditorSummaryHtml();
  assert.match(sum, /A month, after tax/);
  assert.match(sum, /Net worth in 10 years/);
  assert.doesNotMatch(head + sum, /undefined|NaN/);
  d.discardDraft("Move"); m.editing.name = null; m.editing.key = null;
  state.scenarios = was.scenarios; state.purchase = was.purchase; state.invest = was.invest; state.home = was.home; state.scenarioChanges = was.ch; state.baselineScenario = was.base;
});

test("a change can start at an age or when cash reaches an amount, and says when", async function(){
  var sc = await import("../src/components/scenariochanges.js");
  var was = { ch: state.scenarioChanges, scen: state.scenarios, fire: state.fire };
  state.scenarios = (state.scenarios || []).concat(["Wait"]);
  state.fire = Object.assign({}, state.fire, { planningAges: { "": 35 }, scenarioAgePerson: "" });
  state.scenarioChanges = Object.assign({}, state.scenarioChanges, { Wait: [{ id: "w1", kind: "cost", what: "Second car", amount: 300, freq: "Monthly", when: "cash", whenCash: 999999999 }] });
  sc.changeOpen.w1 = true;
  var html = sc.scenarioChangesHtml("Wait");
  assert.match(html, /when cash reaches \$999,999,999/);
  assert.match(html, /cash doesn't reach it in 30 years/);
  assert.match(html, /data-scf="whenCash"/);
  assert.match(html, /<option value="cash" selected>When cash reaches/);
  assert.doesNotMatch(html, /undefined|NaN/);
  delete sc.changeOpen.w1;
  state.scenarioChanges = was.ch; state.scenarios = was.scen; state.fire = was.fire;
});

test("trying a scenario on an account draws the picker, the note on settlement and the chart host", async function(){
  var m = await import("../src/components/scenarioaccount.js");
  var was = { assets: state.assets, accounts: state.accounts, transactions: state.transactions, incomeLog: state.incomeLog, shared: state.shared, ch: state.scenarioChanges, scen: state.scenarios, purchase: state.purchase, invest: state.invest, home: state.home };
  state.assets = [{ id: "c1", what: "Bank One Everyday", category: "Cash", amount: 9000, history: [{ date: "2026-10-30", value: 9000 }] }];
  state.accounts = [{ id: "a1", name: "Bank One Everyday", type: "everyday", link: "asset:c1", buffer: 1000 }];
  state.transactions = []; state.incomeLog = []; state.shared = [];
  state.scenarios = ["Today", "Move"]; state.purchase = { Today: { enabled: false }, Move: { enabled: false } }; state.invest = { Today: { enabled: false }, Move: { enabled: false } }; state.home = { Today: [], Move: [] };
  state.scenarioChanges = { Move: [{ id: "i", kind: "ip", what: "Example unit", price: 400000, depositPct: 20, rate: 6, termYears: 30, repaymentType: "IO", state: "VIC", rentWeekly: 450, vacancyWeeks: 0, mgmtPct: 0, costsYearly: 2400, depreciationYearly: 0, growthPct: "", owner: "", fromYear: 0 }] };
  var html = m.scenarioAccountHtml("Move", "2026-10-31");
  assert.match(html, /data-try-account/);
  assert.match(html, /data-try-settlement/);
  assert.match(html, /isn't taken from this account/);
  assert.match(html, /id="scAcctChart"/);
  assert.doesNotMatch(html, /undefined|NaN/);
  Object.assign(state, { assets: was.assets, accounts: was.accounts, transactions: was.transactions, incomeLog: was.incomeLog, shared: was.shared, scenarioChanges: was.ch, scenarios: was.scen, purchase: was.purchase, invest: was.invest, home: was.home });
});

test("the Calculators page's tools, and a scenario's buy-or-invest summary", async function(){
  var m = await import("../src/components/calculators.js");
  var html = m.calcToolsHtml();
  ["Stamp duty", "Lenders mortgage insurance", "Loan repayments", "What a lender might lend"].forEach(function(t){ assert.match(html, new RegExp(t)); });
  assert.match(html, /data-cq="bp.income"/);
  assert.match(html, /your Money plan|enter yours/, "seeded fields name their source");
  var repWas = { ...m.calcQ.rep };
  Object.assign(m.calcQ.rep, { loan: 600000, rate: 6, term: 30, type: "PI" });
  assert.match(m.calcOutHtml("rep"), /\$3,597\.30/);
  Object.assign(m.calcQ.rep, repWas);
  assert.doesNotMatch(html, /undefined|NaN/);
  var was = { purchase: state.purchase, invest: state.invest };
  state.purchase = Object.assign({}, state.purchase, { "Draft · Buy": { enabled: true, price: 800000, depositPct: 20, rate: 6, ioRate: 6, termYears: 30, state: "VIC", repaymentType: "PI", otherCosts: [] } });
  state.invest = Object.assign({}, state.invest, { "Draft · Buy": { enabled: false } });
  var sum = m.buyInvestSummaryHtml("Draft · Buy");
  assert.match(sum, /Buying a home to live in/);
  assert.match(sum, /\$800,000/);
  assert.match(sum, /data-sc-calc/);
  assert.doesNotMatch(sum, /undefined|NaN/);
  state.purchase = was.purchase; state.invest = was.invest;
});

test("the sheet of changes to add, and three starters for a scenario with none", async function(){
  var sc = await import("../src/components/scenariochanges.js");
  sc.addSheet.open = true; sc.addSheet.scenario = "Move";
  var sheet = sc.addChangeSheetHtml();
  ["rent", "ip", "cost", "sell", "extra"].forEach(function(k){ assert.match(sheet, new RegExp('data-sc-new="' + k + '"')); });
  assert.doesNotMatch(sheet, /data-sc-new="amount"/);
  sc.addSheet.open = false;
  assert.equal(sc.addChangeSheetHtml(), "");
  var was = { ch: state.scenarioChanges };
  state.scenarioChanges = Object.assign({}, state.scenarioChanges, { Empty: [] });
  var html = sc.scenarioChangesHtml("Empty");
  assert.match(html, /sc-starters/);
  assert.equal((html.match(/class="sc-starter"/g) || []).length, 3);
  state.scenarioChanges = was.ch;
});

test("the timeline strip lists each change at its year", async function(){
  var m = await import("../src/components/scenarios.js");
  var was = { ch: state.scenarioChanges, purchase: state.purchase, invest: state.invest, fire: state.fire };
  state.scenarioChanges = Object.assign({}, state.scenarioChanges, { TL: [{ id: "r", kind: "rent", amount: 700, freq: "Weekly", fromYear: 0 }, { id: "s", kind: "cost", what: "A boat", amount: 300, freq: "Monthly", fromYear: 3 }] });
  state.purchase = Object.assign({}, state.purchase, { TL: { enabled: false } }); state.invest = Object.assign({}, state.invest, { TL: { enabled: false } });
  var html = m.scenarioTimelineHtml("TL");
  assert.match(html, /Now<\/span><b>Rent \$700\/wk/);
  assert.match(html, /Year 4<\/span><b>A boat/);
  assert.doesNotMatch(html, /undefined|NaN/);
  Object.assign(state, { scenarioChanges: was.ch, purchase: was.purchase, invest: was.invest, fire: was.fire });
});

test("automatic payments: Needs you links to confirmation and accounts handle setup (v3.196.0)", async function(){
  var S = await import("../src/state.js"), setState = S.setState;
  var { autoPayConfirmationHtml, accountAutoPaysHtml } = await import("../src/components/autopay.js");
  var keep = S.state;
  try {
    setState(Object.assign({}, keep, {
      accounts: [{ name: "Bank One Everyday", type: "everyday" }, { name: "Home Loan", type: "loan" }], transfers: [], shared: [{ id: "l1", what: "Loan repayment" }],
      autoPayments: [{ id: "ap1", what: "Loan repayment", from: "Bank One Everyday", to: "Home Loan", amount: 1850, freq: "Monthly", start: "2026-10-15", asksFrom: "2026-10-01", answers: {} }]
    }));
    var { homeSummaryHtml } = await import("../src/components/home.js");
    var { autoPayReminders } = await import("../src/lib/notifications.js");
    var { dueAutoPays } = await import("../src/calc/autopay.js");
    var todos = autoPayReminders(S.state, "2026-10-15");
    var html = homeSummaryHtml("2026-10-15", { todos, know: false });
    assert.match(html, /data-home-card="needs"[\s\S]*data-notif-action="autopay" data-notif-line="ap1" data-notif-due="2026-10-15"/);
    assert.equal((html.match(/did it go through/g) || []).length, 1);
    var payment = dueAutoPays(S.state, "2026-10-15")[0];
    assert.match(autoPayConfirmationHtml(payment, false), /Yes, \$1,850\.00/);
    assert.match(autoPayConfirmationHtml(payment, false), /data-ap-skip/);
    assert.match(autoPayConfirmationHtml(payment, true), /ap-other-amount[\s\S]*The amount from now on/);
    var acct = accountAutoPaysHtml(S.state.accounts[1], "2026-10-01");
    assert.match(acct, /data-ap-field="from"[\s\S]*Bank One Everyday/);
    assert.match(acct, /Next on/);
    assert.match(acct, /data-ap-add="Home Loan"/);
    assert.ok(!/NaN|undefined/.test(html + acct));
  } finally { setState(keep); }
});

// Item 243: a loan as the bank charged it — this year's charges, and the bank's repayment when it differs.
test("Property → Loans: the bank's interest charges and repayment", async function(){
  const { loanBankHtml } = await import("../src/components/properties.js");
  var l = { id: "L1", what: "Loan A", balance: 365000, rate: 6, termYears: 25, repaymentType: "PI", settlementDate: "2020-01-01",
    bankRepayment: { amount: 2500, freq: "Monthly" },
    charges: [{ id: "a", date: "2026-07-31", amount: 1800, kind: "interest" }, { id: "b", date: "2026-08-31", amount: 1790.5, kind: "interest" }] };
  var html = loanBankHtml(l, "2026-09-10");
  assert.match(html, /Interest the bank charged FY26\/27/);
  assert.match(html, /3,590\.50/);
  assert.match(html, /2 charges/);
  assert.match(html, /data-loan-usebank/);
  assert.doesNotMatch(html, /NaN|undefined/);
  var none = loanBankHtml({ id: "L2", balance: 1000, rate: 5, termYears: 10, repaymentType: "PI", charges: [] }, "2026-09-10");
  assert.match(none, /worked out from the balance and rate/);
  assert.doesNotMatch(none, /data-loan-usebank/);
});

// Item 244: an investment property's Activity — everything logged this year, from the one ledger.
test("Property → Activity: logged records, their return lines, remove and move", async function(){
  const { propertyActivityHtml } = await import("../src/components/propertyactivity.js");
  var p = { id: "p1", what: "1 Example St", kind: "IP", income: [], loans: [{ id: "L1", what: "Loan A", balance: 1000, rate: 5, charges: [{ id: "c1", date: "2026-07-31", amount: 400, kind: "interest", what: "Interest Charge" }] }],
    expenses: [{ id: "ins", what: "Landlord insurance", amount: 1200, freq: "Yearly" }],
    agentStatements: [{ id: "a", date: "2026-08-01", rent: 2000, water: 0, fees: 120, waterRates: 0, others: [], net: 1880, incomeId: null, txIds: [] }] };
  var html = propertyActivityHtml(p, "2026-09-30");
  assert.match(html, /2 records/);
  assert.match(html, /Property manager statement/);
  assert.match(html, /Agent fees/);
  assert.match(html, /Interest on loans/);
  assert.match(html, /data-pa-del="statement:a"/);
  assert.match(html, /data-pa-del="charge:c1:L1"/);
  assert.match(html, /data-pa-charge-add="p1"/);
  assert.doesNotMatch(html, /NaN|undefined/);
  assert.match(propertyActivityHtml({ id: "p2", kind: "IP", income: [], expenses: [], loans: [] }, "2026-09-30"), /Nothing logged for this property yet/);
});

// Item 246: the rental tax pack — every schedule line, where it came from, and what's logged.
test("Reports → Rental tax pack", async function(){
  const { taxPackReport } = await import("../src/calc/taxpack.js");
  const { state } = await import("../src/state.js");
  var saved = state.properties;
  state.properties = [{ id: "p1", what: "1 Example St", kind: "IP", income: [{ what: "Rent", amount: 500, freq: "Weekly" }], expenses: [], loans: [{ id: "L1", what: "Loan A", balance: 100000, rate: 6, charges: [{ id: "c", date: "2026-07-31", amount: 500, kind: "interest" }] }],
    agentStatements: [{ id: "a", date: "2026-08-01", rent: 2000, water: 0, fees: 120, waterRates: 0, others: [], net: 1880, incomeId: null, txIds: [] }] }];
  try {
    var rep = taxPackReport({ today: "2026-09-30" });
    assert.equal(rep.title, "Rental tax pack");
    var line = function(l){ return rep.rows.find(function(r){ return r.cells.line === l; }); };
    assert.equal(line("Rental income").cells.value, 26000);
    assert.equal(line("Rental income").cells.logged, 2000);
    assert.equal(line("Agent fees").cells.logged, -120);
    assert.match(line("Interest on loans").cells.source, /Bank's charges to/);
    assert.ok(rep.rows.some(function(r){ return r.cls === "total"; }));
  } finally { state.properties = saved; }
});

// Issue audit: exercise the new builders alongside the older page builders.
import { recurringRuleManagerHtml, categoryInsightsHtml } from "../src/components/recurringrules.js";
import { planningReadinessHtml, reportDisclosureHtml, reportChooserResultsHtml, REPORT_DESCRIPTIONS, reportSummaryHtml, reportPresentationHtml, reportTableHtml, reportDisplay } from "../src/components/reports.js";
test('report chooser descriptions cover the catalogue and search safely by purpose', async () => {
  const { REPORTS } = await import('../src/calc/reports.js');
  for(const r of REPORTS) assert.ok(REPORT_DESCRIPTIONS[r.key], 'Missing description for '+r.key);
  assert.match(reportChooserResultsHtml('running balance'), /data-report="cashflow"/);
  assert.doesNotMatch(reportChooserResultsHtml('running balance'), /data-report="categories"/);
  // The app assessment: no search, the reports as eight families — each report once (a family's card is its first view,
  // its chips the others), so nothing that was reachable isn't.
  const { REPORT_FAMILIES } = await import("../src/calc/reports.js");
  const all = reportChooserResultsHtml('');
  assert.match(all, /<div class="rp-families">/);
  assert.match(all, /<strong>Cash flow[\s\S]*?<\/strong><span>Money in and out/);
  assert.equal(REPORT_FAMILIES.length, 8);
  assert.deepEqual(REPORT_FAMILIES.flatMap(f => f.reports).sort(), REPORTS.map(r => r.key).sort(), "every report in exactly one family");
  const keys = [...all.matchAll(/data-report="([a-z]+)"/g)].map(m => m[1]);
  assert.equal(new Set(keys).size, keys.length, "no report offered twice");
  const empty = reportChooserResultsHtml('<script>');
  assert.match(empty, /No reports match/);
  assert.doesNotMatch(empty, /<script>/);
  assert.match(empty, /data-report-search-clear/);
  const saved = state.savedReports;
  try{
    state.savedReports = [{id:'sample-pin', key:'categories', name:'Spending · Last 12 months'}];
    const pinned = reportChooserResultsHtml('last 12');
    assert.match(pinned, /data-report-saved="sample-pin"/);
    assert.doesNotMatch(pinned, /No reports match/);
  } finally { state.savedReports = saved; }
});
import { reportDisclosure } from "../src/calc/planningreadiness.js";
test("recurring management and partial-profile disclosures render without private data", () => {
  const rule = { id: "sample-rule", what: "Sample service", kind: "Expense", amount: 25,
    frequency: "Monthly", startDate: "2026-01-31", category: "Utilities", enabled: true };
  for(const editing of [null, rule.id]){
    const html = recurringRuleManagerHtml([rule], [], [], "2026-11-03", editing);
    assert.match(html, /recurringRuleForm/);
    assert.match(html, /btn-danger/);
    assert.doesNotMatch(html, /undefined|NaN/);
  }
  assert.match(categoryInsightsHtml([], "2026-11-03"), /No category/);
  const setup = planningReadinessHtml({}, "2026-11-03");
  assert.match(setup, /data-setup-go="plan" data-setup-sub="goals"/);
  assert.equal((setup.match(/data-setup-go=/g) || []).length, 5);
  assert.match(reportDisclosureHtml(reportDisclosure({}, "2026-11-03", {}), true), /<details open>/);
});

test("the Investments purchase table uses cash and offsets, without assuming unsold shares fund settlement", async function(){
  const { setState, migrateState } = await import("../src/state.js");
  const { demoHousehold } = await import("../src/calc/demo.js");
  const { recalcComputedItems } = await import("../src/calc/engine.js");
  const { netWorthPurchaseHtml } = await import("../src/components/assets.js");
  const { canBuy } = await import("../src/calc/canbuy.js");
  const keep=state;
  try {
    setState(migrateState(demoHousehold("2026-10-15"))); recalcComputedItems();
    const buy=canBuy(state.scenarios.find(s=>state.purchase[s] && state.purchase[s].enabled));
    const html=netWorthPurchaseHtml();
    assert.match(html,/Cash and offsets available/);
    assert.ok(html.includes(fmtCurrencyForTest(buy.available)));
    assert.ok(html.includes(fmtCurrencyForTest(buy.short)));
    assert.match(html,/Selling investments is not assumed/);
    assert.doesNotMatch(html,/Liquid assets \(cash \+ shares/);
  } finally {setState(keep);}
  function fmtCurrencyForTest(n){return new Intl.NumberFormat('en-AU',{style:'currency',currency:'AUD',maximumFractionDigits:0}).format(n);}
});

// #254: the shared field builder — runs for every kind, ties label/help/error together, escapes what it's given.
import { fieldHtml } from "../src/lib/field.js";
test("fieldHtml builds a labelled control for each kind, and escapes what it's given", () => {
  for(const type of ["text", "number", "date", "url", "select", "textarea"]){
    const html = fieldHtml({ id: "f-" + type, label: "Amount", type, value: "5", options: [{ value: "5", label: "Five" }], unit: "$", help: "Help", required: true });
    assert.ok(html.includes('for="f-' + type + '"') && html.includes('id="f-' + type + '"'), type + ": label not tied to its control");
    assert.ok(html.includes('aria-describedby="f-' + type + '-help f-' + type + '-error"'), type + ": help/error not described");
  }
  const bad = fieldHtml({ id: "x", label: '<img src=x onerror=alert(1)>', value: '"><script>', error: "<b>no</b>" });
  assert.ok(!bad.includes("<img") && !bad.includes("<script") && !bad.includes("<b>"), "unescaped text in a field");
  assert.ok(bad.includes('aria-invalid="true"'), "an error isn't marked invalid");
  assert.match(fieldHtml({ id: "s", label: "Pick", type: "select", value: "b", options: [{ value: "a" }, { value: "b" }] }), /value="b" selected/);
  assert.throws(() => fieldHtml({ label: "No id" }));
  assert.throws(() => fieldHtml({ id: "y", attrs: { 'onclick="x"': "1" } }));
});

// Grouped claims keep their selected value and escape imported names.
test("shared select groups preserve selection and escape labels", () => {
  const html=fieldHtml({id:"claim",label:"Claimed by",type:"select",value:"property:p1",options:[{value:"Alex"},{label:'<Property>',options:[{value:"property:p1",label:'<Example>'}]}]});
  assert.match(html, /<optgroup label="&lt;Property&gt;">/);
  assert.match(html, /value="property:p1" selected>&lt;Example&gt;/);
});

test("one property cost has stable, distinct field ids on Budget and Property", () => {
  const item={id:"cost-1",what:"Insurance",amount:120,freq:"Monthly"};
  const render=(scope,index)=>modernPlainRowHtml(item,index,"propexp:p1",{}, {fieldScope:scope});
  const ids=html=>[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
  const budget=ids(render("budget",0)), property=ids(render("property",0));
  assert.deepEqual(ids(render("budget",2)),budget,"sorting the rows changed their field identities");
  assert.equal(new Set([...budget,...property]).size,budget.length+property.length,"two editor surfaces share field ids");
});

// Income's conditional schedule/sacrifice forms share labels/help without changing their values.
import { modernIncomeRowHtml } from "../src/components/income.js";
test("income schedules retain monthly, weekly and fortnightly selections", () => {
  const base={id:"example-pay",what:"Example pay",incomeType:"Net",amount:2000};
  const monthly=modernIncomeRowHtml({...base,freq:"Monthly",payDay:"last"},0,0);
  assert.match(monthly,/value="last" selected>Last day/);
  assert.match(monthly,/Pay day of month/);
  const weekly=modernIncomeRowHtml({...base,freq:"Weekly",payWeekday:0},0,0);
  assert.match(weekly,/value="0" selected/);
  assert.match(weekly,/Pay weekday/);
  assert.doesNotMatch(weekly,/f-payanchor/);
  const fortnight=modernIncomeRowHtml({...base,freq:"Fortnightly",payAnchor:"2026-10-01"},0,0);
  assert.match(fortnight,/class="field-control fbox-control(?: has-pre)?(?: has-suf)? f-payanchor"[^>]*value="2026-10-01"/);
  assert.match(fortnight,/fortnightly cycle/);
});
test("income sacrifice and pay-change controls are named, grouped and escaped", () => {
  const base={id:"example-pay",what:'Example <pay>',incomeType:"Net",amount:2000,freq:"Monthly"};
  const html=modernIncomeRowHtml({...base,sacrificeMode:"percent",sacrificeValue:5},0,0);
  assert.match(html,/Sacrifice percentage/);
  assert.match(html,/class="field-control fbox-control(?: has-pre)?(?: has-suf)? f-sacrificevalue"[^>]*max="100"[^>]*value="5"/);
  assert.match(html,/<fieldset class="pay-change"><legend class="field-label">Record a pay change/);
  assert.match(html,/New amount/);
  assert.doesNotMatch(html,/<pay>/);
  assert.match(modernIncomeRowHtml({...base,sacrificeMode:"amount",sacrificeValue:500},0,0),/Sacrifice amount/);
  assert.doesNotMatch(modernIncomeRowHtml({...base,sacrificeMode:"none"},0,0),/f-sacrificevalue/);
  assert.doesNotMatch(modernIncomeRowHtml({...base,computed:true},0,0),/field-control|data-pay-change/);
});

import { modernAssetRowHtml, modernVehicleRowHtml, modernAssetRowOpen } from "../src/components/assets.js";
test("basic asset fields keep categories, linked labels and separate Details actions", () => {
  for(const category of ['Cash','Super','Other']){
    const html=modernAssetRowHtml({id:'example-asset',what:'Example <asset>',category,amount:5000,person:'Alex'},2,0);
    assert.match(html,/class="field-control fbox-control(?: has-pre)?(?: has-suf)? a-what"/);
    assert.match(html,new RegExp('value="'+category+'" selected'));
    assert.match(html,/View details<\/button>/);
    assert.doesNotMatch(html.split('<script')[0], /<button|<a /, 'an interactive Details action is nested inside the row button');
    assert.doesNotMatch(html,/<asset>/);
    if(category==='Super') assert.match(html,/employer super after contributions tax/);
    const value = html.match(/class="field-control fbox-control(?: has-pre)?(?: has-suf)? a-amount" aria-describedby="([^"]+)"/);
    const record = html.match(/data-asset-log="2" aria-describedby="([^"]+)"/);
    assert.equal(record[1], value[1].split(" ")[0], "Record value describes the emitted Value field help");
    assert.ok(html.includes('id="'+record[1]+'"'), "the action description exists");
  }
});
test("asset renderers follow shared open keys and preserve blank versus zero depreciation", () => {
  modernAssetRowOpen['assets:2']=true;
  try{
    const base={id:'example-car',what:'Example vehicle',category:'Vehicle',amount:20000,purchasePrice:20000,purchaseDate:'2024-01-01'};
    const html=modernVehicleRowHtml({...base,depreciationRate:null},2,0);
    assert.match(html,/<div class="m-row open"/);
    assert.doesNotMatch(html,/<script/);
    assert.match(html,/class="field-control fbox-control(?: has-pre)?(?: has-suf)? v-deprate"[^>]*value=""/);
    assert.match(html,/Blank or 0 applies no depreciation/);
    const record = html.match(/data-asset-log="2" aria-describedby="([^"]+)"/);
    assert.ok(record && html.includes('class="field-help" id="'+record[1]+'"'), "vehicle recording describes its visible snapshot help");
    assert.match(modernVehicleRowHtml({...base,depreciationRate:0},2,0),/class="field-control fbox-control(?: has-pre)?(?: has-suf)? v-deprate"[^>]*value="0"/);
    assert.match(modernAssetRowHtml({id:'example-cash',category:'Cash',what:'Example cash',amount:5000},2,0),/<div class="m-row open"/);
  }finally{ delete modernAssetRowOpen['assets:2']; }
});


test('report summaries preserve formatting, remaining fields, headings and safe text', () => {
  const rep={key:'invest',title:'Sample',columns:[{key:'name',label:'Holding'},{key:'value',label:'Value',num:true},{key:'total',label:'Total return',num:true},{key:'annual',label:'A year',num:true,pct:true},{key:'cost',label:'Cost',num:true}],rows:[{cls:'head',cells:{name:'Section'}},{cells:{name:'<Sample>',value:-100,total:0,annual:12.5,cost:null}}]};
  const html=reportSummaryHtml(rep);
  assert.match(html,/&lt;Sample/); assert.doesNotMatch(html,/<Sample>/);
  assert.match(html,/12.5%/); assert.match(html,/−\$100/); assert.match(html,/\$0/);
  assert.match(html,/data-report-field="cost"><dt>Cost<\/dt><dd class="rp-figure">—/);
  assert.match(html,/Details/);
  assert.match(reportPresentationHtml(rep),/data-report-full-table/);
  assert.doesNotMatch(reportTableHtml(rep),/rp-mobile-summary|data-report-full-table/);
});
test('property summaries select one named column and retain all entity options', () => {
  const rep={key:'property',columns:[{key:'line',label:''},{key:'a',label:'Property A',num:true},{key:'b',label:'Property B',num:true}],rows:[{cells:{line:'Rent',a:100,b:200}}]};
  const before=reportDisplay.entity;
  try{
    reportDisplay.entity={property:'b'};
    const html=reportSummaryHtml(rep);
    assert.match(html,/value="a"/); assert.match(html,/value="b" selected/);
    assert.match(html,/\$200/); assert.doesNotMatch(html,/\$100/);
  } finally {reportDisplay.entity=before;}
});


test('scenario summary selects safely, falls back to household and keeps complete metrics', async () => {
  const {compareHtml,compareDisplay}=await import('../src/components/compare.js');
  const row=(scenario,isBaseline)=>({scenario,isBaseline,upfront:100000,available:50000,short:isBaseline?0:50000,monthBeforeTax:-1000,monthAfterTax:-500,monthUnderStress:-2000,lowestCash:-5000,netWorth:[5,10,20].map(year=>({year,value:100000,vsBase:0})),aheadFrom:null,verdict:'Sample verdict <text>'});
  const before=compareDisplay.scenario;
  try{
    compareDisplay.scenario='<Sample scenario>';
    const rows=[row('Household',true),row('<Sample scenario>',false)];
    const html=compareHtml(rows);
    assert.match(html,/value="&lt;Sample scenario&gt;" selected/);
    assert.doesNotMatch(html,/<Sample scenario>/);
    assert.match(html,/Funding incomplete/);
    assert.match(html,/Fund the gap before interpreting cash survival/);
    assert.match(html,/Sample verdict &lt;text&gt;/);
    assert.match(html,/data-cmp-full-table-toggle/);
    assert.match(html,/data-cmp-metric="Net worth in 20 years"/);
    compareDisplay.scenario='Removed';
    assert.match(compareHtml(rows),/value="Household" selected/);
    assert.equal(compareHtml(rows.slice(0,1)),'');
  } finally {compareDisplay.scenario=before;}
});


test('projection reading preserves milestones, short horizons and safe scenario labels', async () => {
  const {projectionTablesHtml,projectionDisplay}=await import('../src/components/projections.js');
  const before=projectionDisplay.scenario;
  const points=[200000,550000,1000000,1600000].map((y,x)=>({x,y,debt:x<2?100000:0}));
  const rows=[{label:'<Sample scenario>',colorClass:'series-color-0',points}];
  try{
    projectionDisplay.scenario='<Sample scenario>';
    const html=projectionTablesHtml(rows,3,true);
    assert.match(html,/value="&lt;Sample scenario&gt;" selected/);
    assert.doesNotMatch(html,/<Sample scenario>/);
    assert.match(html,/today's dollars/);
    assert.match(html,/data-proj-reading-year="3"><dt>Year 3<\/dt><dd>\$1,600,000/);
    assert.match(html,/First reaches \$500k<\/dt><dd>yr 1/);
    assert.match(html,/data-proj-reading-loans>yr 2/);
    assert.match(html,/data-proj-reading-full-toggle/);
    const short=projectionTablesHtml([{...rows[0],points:points.slice(0,2)}],1,false);
    assert.equal((short.match(/data-proj-reading-year=/g)||[]).length,2);
    assert.match(short,/future dollars/);
    const noTarget=projectionTablesHtml([{...rows[0],points:[{x:0,y:100000,debt:0},{x:1,y:200000,debt:0}]}],1,true);
    assert.doesNotMatch(noTarget,/class="proj-reading-details"/);
    assert.equal(projectionTablesHtml([],3,true),'');
    assert.equal(projectionTablesHtml([{...rows[0],points:[]}],3,true),'');
    projectionDisplay.scenario='Removed';
    assert.match(projectionTablesHtml(rows,3,true),/value="&lt;Sample scenario&gt;" selected/);
    const stress=projectionTablesHtml([{...rows[0],illustrativeStress:true}],3,true);
    assert.match(stress,/Illustrative stress scenario; excluded from the saved-plan ranking/);
  } finally {projectionDisplay.scenario=before;}
});


test('spending month numbers retain refunds, zeroes, totals and partial-month context', async () => {
  const {trendNumbersTableHtml,trendDisplay}=await import('../src/components/expenses-trends.js');
  const before=trendDisplay.month;
  try{
    trendDisplay.month='Removed';
    const html=trendNumbersTableHtml({months:['2026-09','2026-10'],complete:false,rows:[{category:'<Sample category>',values:[-100,0]}],totals:[-100,0]});
    assert.match(html,/value="2026-10" selected/);
    assert.match(html,/so far/);
    assert.match(html,/&lt;Sample category&gt;/); assert.doesNotMatch(html,/<Sample category>/);
    assert.match(html,/-\$100/); assert.match(html,/\$0/);
    assert.match(html,/trend-month-total/);
    assert.match(html,/role="region" aria-label="Spending by category and month/);
    assert.equal(trendNumbersTableHtml({months:[],rows:[],totals:[]}),'');
  } finally {trendDisplay.month=before;}
});
test('purchase funding retains empty guidance and adds all four values to phone reading', async () => {
  const {setState,migrateState}=await import('../src/state.js');
  const {demoHousehold}=await import('../src/calc/demo.js');
  const {netWorthPurchaseHtml,purchaseDisplay}=await import('../src/components/assets.js');
  const {recalcComputedItems}=await import('../src/calc/engine.js');
  const keep=state, selected=purchaseDisplay.scenario;
  try{
    setState(migrateState(demoHousehold('2026-10-15')));recalcComputedItems();
    purchaseDisplay.scenario='Removed';
    const html=netWorthPurchaseHtml();
    for(const i of [0,1,2,3])assert.ok(html.includes('data-funding-field="'+i+'"'));
    assert.match(html,/Net worth after costs \(if funded\)/);
    assert.match(html,/any funding gap is filled/);
    assert.match(html,/Selling investments is not assumed/);
    assert.match(html,/data-funding-full-toggle/);
    for(const s of state.scenarios) if(state.purchase[s])state.purchase[s].enabled=false;
    const empty=netWorthPurchaseHtml();
    assert.match(empty,/Turn on the purchase calculator/);
    assert.doesNotMatch(empty,/data-funding-scenario|<table/);
  } finally {setState(keep);purchaseDisplay.scenario=selected;}
});


test('statement fields have holding-scoped linked labels, help and unique reserved errors', () => {
  const st={fy:2025,units:100,m20:-100};
  const html=statementsSectionHtml({id:'sample-a',taxStatements:[st,{...st,fy:2024}]},0)+statementsSectionHtml({id:'sample-b',taxStatements:[st]},0);
  const ids=[...html.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,ids.length);
  const controls=[...html.matchAll(/<(?:input|select)[^>]* id="([^"]+)"[^>]*>/g)];
  assert.equal(controls.length,42);
  for(const [,id] of controls){
    assert.ok(html.includes('for="'+id+'"'));
    assert.ok(html.includes('id="'+id+'-error"'));
  }
  assert.match(html,/field-help[^>]*>Spreads the AMIT adjustment/);
  assert.doesNotMatch(html,/ title=/);
  assert.match(html,/value="-100"/);
});


test("budget comparison has explicit amounts and a text alternative to its rings",async function(){
  const {budgetComparisonHtml}=await import("../src/components/budgetcomparison.js");
  const name=state.scenarios[0];
  const html=budgetComparisonHtml(name,name,'Example <scenario>');
  assert.match(html,/Example &lt;scenario/);assert.match(html,/Essentials change/);
  assert.match(html,/Other spending \/ allocations/);assert.match(html,/Loan principal is not added again/);
  assert.doesNotMatch(html,/NaN|Infinity|undefined/);
});

test("Spending category figures have exact accessible values and escape category names", () => {
  const html = categoryChartHtml([{ key: 'Sample <category> "A"', monthly: 100 }, { key: 'Other', monthly: 100 }], '/mo');
  assert.match(html, /role="img" aria-label="Sample &lt;category&gt; &quot;A&quot;: \$100\/mo \(50%\)"/);
  assert.doesNotMatch(html, /Sample <category>/);
  const refund = categoryChartHtml([{ key: 'One', monthly: 100 }, { key: 'Two', monthly: -50 }], '');
  assert.match(refund, /net refund/);
  assert.doesNotMatch(refund, /title="More came back/);
});


test("Tax warning help retains the approximation and remains separately hideable", async () => {
  const { taxNoteHelpHtml } = await import('../src/components/income.js');
  const div293 = taxNoteHelpHtml('div293', true);
  assert.match(div293, /taxable income \+ your within-cap concessional contributions/);
  assert.match(div293, /adding back net investment losses, and ignoring reportable fringe benefits\. Check with your accountant\./);
  const hidden = taxNoteHelpHtml('mls', false);
  assert.match(hidden, /<div data-tax-note-help="mls" hidden><p class="ledger-note help">/);
  assert.match(hidden, /taxable income \+ your reportable super contributions/);
  assert.doesNotMatch(div293 + hidden, / title=/);
});


test("Property figure explanations follow the property's kind and available figures", async () => {
  const { propertyFiguresExplanationHtml } = await import("../src/components/properties.js");
  const p = {kind:"IP", value:500000, purchasePrice:400000, acquisitionCosts:[], income:[{amount:1000,freq:"Monthly"}], expenses:[], loans:[{balance:450000,offsetBalance:10000,rate:6,termYears:30,repaymentMode:"manual",manualRepaymentAmount:3000,manualRepaymentFreq:"Monthly"}]};
  const html = propertyFiguresExplanationHtml(p);
  assert.match(html, /above 80% typically triggers Lenders Mortgage Insurance/);
  assert.match(html, /Net of offset:/);
  assert.match(html, /Negatively geared/);
  assert.match(html, /Gross yield:/);
  assert.match(html, /Yield on cost:/);
  assert.match(html, /Capital gain:/);
  assert.match(html, /Add the purchase date/);
  assert.doesNotMatch(html, /title=|undefined|NaN/);
  const home = propertyFiguresExplanationHtml({...p, kind:"PPOR", purchasePrice:null, loans:[]});
  assert.match(home, /Loan repayment:/);
  assert.match(home, /Usable equity:/);
  assert.doesNotMatch(home, /Gearing:|Gross yield:|Yield on cost:|Capital gain:/);
});


test("Reports names the selected year and states actual screen/print dates", async function(){
  const r = await import("../src/components/reports.js"), p = await import("../src/calc/ledger.js");
  const keep = {basis:state.yearBasis,period:p.periodSelection(),key:r.reportShown.key,range:r.reportFrame.range,from:r.reportFrame.from,to:r.reportFrame.to};
  try {
    state.yearBasis = "financial"; p.setPeriod(2025,"","2026-11-03");
    r.reportShown.key = "categories"; r.reportFrame.range = "period";
    const html = r.reportsPageHtml(r.reportOpts("2026-11-03"));
    assert.match(html, /Selected year · FY25\/26/);
    assert.match(html, /Report dates/);
    assert.match(html, /1 Jul 2025 – 30 Jun 2026/);
    assert.doesNotMatch(html, /The header.s year/);
    assert.match(r.reportPrintHtml(), /1 Jul 2025 – 30 Jun 2026/);
    r.reportFrame.range="custom"; r.reportFrame.from="2025-08-01"; r.reportFrame.to="2025-08-31";
    const custom = r.reportsPageHtml(r.reportOpts("2026-11-03"));
    assert.equal((custom.match(/1 Aug 2025 – 31 Aug 2025/g)||[]).length, 1, "custom dates are stated once");
  } finally {
    state.yearBasis=keep.basis; p.setPeriod(keep.period.year,keep.period.month);
    r.reportShown.key=keep.key; r.reportFrame.range=keep.range; r.reportFrame.from=keep.from; r.reportFrame.to=keep.to;
  }
});


test("long forms reserve a polite announcement before their first error", async function(){
  const { errorSummaryLiveHtml } = await import("../src/lib/error-summary.js");
  const html=errorSummaryLiveHtml();
  assert.match(html,/class="visually-hidden"/);
  assert.match(html,/aria-live="polite" aria-atomic="true"/);
  assert.doesNotMatch(html,/role="alert"/);
});


test("bill confirmation separates controls and identifies each due payment", async () => {
  const {expenseReviewRowsHtml}=await import('../src/components/expenses-bills.js');
  const html=expenseReviewRowsHtml([{key:0,id:'bill-example',what:'Spending',due:'2026-09-01',amount:100,checked:true},
    {key:1,id:'bill-example',what:'Spending',due:'2026-10-01',amount:100,checked:true},
    {key:2,id:'card-bill',what:'Streaming',due:'2026-10-06',amount:20,checked:true,card:'Credit Card',payOn:'2026-10-27'}],
    [{id:'bill-example',what:'Spending',category:'Utilities',account:'Bank One <example>'},
     {id:'card-bill',what:'Streaming',category:'Subscriptions',account:'Credit Card'}]);
  assert.equal((html.match(/class="bc-confirm-row"/g)||[]).length,3);
  assert.equal((html.match(/<label/g)||[]).length,9);
  assert.match(html,/Confirm Spending due 1 Sep 2026/);
  assert.match(html,/Confirm Spending due 1 Oct 2026/);
  assert.match(html,/Utilities · Bank One &lt;example/);
  assert.match(html,/name saved in Budget/);
  assert.doesNotMatch(html,/<label class="bc-confirm-row"/);
  // A bill on a card says so, and which repayment it goes out with — not just its line's account.
  assert.match(html,/Subscriptions · On Credit Card/);
  assert.match(html,/Goes out with the 27 Oct 2026 repayment/);
});


test("payslip preview names its destination and requires an explicit YTD save", async () => {
  const {withholdingCheckHtml,payslipRead}=await import('../src/components/income.js');
  const oldTax=state.tax, oldIncome=state.income;
  try{
    state.income=[{id:'example-pay',what:'Salary',person:'Sam',incomeType:'Gross',amount:6000,freq:'Monthly'}];
    state.tax=Object.assign({},state.tax,{settings:{Sam:{ytd:{asOf:'2026-11-01',gross:30000,withheld:6000}}}});
    payslipRead.Sam={periodStart:'2026-10-01',periodEnd:'2026-10-31',gross:6000,tax:1000,net:5000,super:600,ytd:{gross:20000,tax:4000},found:['gross','tax','net']};
    const html=withholdingCheckHtml('Sam');
    assert.match(html,/Review for <b>Sam<\/b>/);
    assert.match(html,/Replace newer year-to-date figures/);
    assert.match(html,/data-slip-before=/);
    assert.match(html,/Dismiss review/);
    assert.match(html,/data-slip-pick=/);
    assert.equal(state.tax.settings.Sam.ytd.gross,30000);
    payslipRead.Sam={error:'Unreadable <source>',pasted:true,sourceText:'</textarea><script>example</script>'};
    const failed=withholdingCheckHtml('Sam');
    assert.match(failed,/&lt;\/textarea&gt;&lt;script&gt;/);
    assert.doesNotMatch(failed,/<script>example/);
    assert.match(failed,/Dismiss review/);
  }finally{state.tax=oldTax;state.income=oldIncome;delete payslipRead.Sam;}
});


test("broker review requires ambiguous destinations and keeps a selected holding through reorder", async () => {
  const b=await import('../src/components/brokertrades.js'), old=state.assets;
  try{
    state.assets=[{id:'example-first',what:'Alex holding',person:'Alex',category:'Shares',symbol:'EXA',quantity:100,currency:'AUD'},
      {id:'example-second',what:'Sam holding',person:'Sam',category:'Shares',symbol:'EXA',quantity:100,currency:'USD'}];
    b.readTradesText('Date,Code,Side,Quantity,Price,Currency\n2026-10-01,EXA,Buy,100,20,USD');
    assert.equal(b.currentTradePlan()[0].needsChoice,true);
    assert.match(b.tradesCardHtml(),/Choose a holding/);
    b.tradesUi.choice.EXA=b.tradeHoldingKey(state.assets[1]);
    state.assets.reverse();
    assert.equal(b.currentTradePlan()[0].target,0);
    assert.equal(b.currentTradePlan()[0].currencyProblem,'');
    state.assets[0].currency='AUD';
    assert.match(b.currentTradePlan()[0].currencyProblem,/does not match/);
    state.assets.shift();
    assert.equal(b.currentTradePlan()[0].needsChoice,true);
    b.readTradesText('Date,Code,Side,Quantity,Price,Currency\n2026-10-01,EXA,Buy,100,20,AUD\n2026-10-02,EXA,Buy,100,30,USD');
    b.tradesUi.choice.EXA=b.tradeHoldingKey(state.assets[0]);
    assert.match(b.currentTradePlan()[0].currencyProblem,/AUD.*USD/);
    b.tradesUi.sourceText='</textarea><script>example</script>';
    assert.match(b.tradesCardHtml(),/&lt;\/textarea&gt;&lt;script&gt;/);
    assert.doesNotMatch(b.tradesCardHtml(),/<script>example/);
    const request=b.beginTradesRead('Example draft'); b.cancelTradesRead();
    assert.equal(b.useParsedTrades({trades:[]},request),null);
    assert.equal(b.failTradesRead(request),false);
  }finally{state.assets=old;b.cancelTradesRead();}
});

test("a spreadsheet row import's panel: every state, destinations named, duplicates left out, text escaped (#265)", async () => {
  const { rowImportPanelHtml } = await import("../src/components/rowimport.js");
  const name = 'Example <b>"file"</b>.csv';
  assert.match(rowImportPanelHtml("assets", { status: "reading", name }), /Reading <b>Example &lt;b&gt;&quot;file&quot;&lt;\/b&gt;\.csv<\/b>…/);
  assert.match(rowImportPanelHtml("assets", { status: "reading", name }), /data-rowimport-cancel/);
  assert.match(rowImportPanelHtml("income", { status: "error", name }), /data-rowimport-retry/);
  assert.match(rowImportPanelHtml("assets", { status: "review", name, parsed: { headerOk: false, valid: [], errors: [] } }), /"What" and "Category"/);
  assert.match(rowImportPanelHtml("expenses", { status: "review", name, parsed: { headerOk: true, valid: [], errors: [] } }), /No rows found/);
  const valid = [
    { what: "Gym <x>", amount: 40, freq: "Monthly", source: "Shared", propertyId: null, account: "Bank One", duplicate: null },
    { what: "Strata", amount: 300, freq: "Quarterly", source: "1 Example St", propertyId: "p1", account: "", duplicate: null },
    { what: "Water", amount: 90, freq: "Quarterly", source: "Housing", propertyId: null, account: "", duplicate: "existing" },
    { what: "Gym <x>", amount: 40, freq: "Monthly", source: "Shared", propertyId: null, account: "", duplicate: "file" }
  ];
  const r = { status: "review", name, includeDups: false, note: "Note <i>", parsed: { headerOk: true, valid, errors: [{ row: 7, reason: 'Missing "What"' }] } };
  const html = rowImportPanelHtml("expenses", r);
  assert.match(html, /2 expenses ready to import<\/b> from .* · 1 skipped · 2 left out/);
  assert.match(html, /Import 2 expenses/);
  assert.match(html, /<td>Budget<\/td>/);
  assert.match(html, /<td>1 Example St<\/td>/);
  assert.match(html, /1 already in the household, 1 repeating an earlier row in this file/);
  assert.match(html, /Water · Home costs/);
  assert.ok(!/<x>|<i>/.test(html), "row text and notes are escaped");
  assert.match(rowImportPanelHtml("expenses", Object.assign({}, r, { includeDups: true })), /Import 4 expenses/);
  const unsaved = rowImportPanelHtml("expenses", Object.assign({}, r, { status: "unsaved" }));
  assert.match(unsaved, /Not saved — nothing was imported/);
  assert.match(unsaved, />Try again</);
  assert.match(rowImportPanelHtml("income", { status: "review", name, parsed: { headerOk: true, errors: [], valid: [{ what: "Pay", person: "Sam", incomeType: "Net", amount: 1, freq: "Monthly", duplicate: null }] } }), /Income · Sam/);
  const dupOnly = rowImportPanelHtml("assets", { status: "review", name, parsed: { headerOk: true, errors: [], valid: [{ what: "Savings", category: "Cash", amount: 5, duplicate: "existing" }] } });
  assert.ok(!/data-rowimport-confirm/.test(dupOnly), "nothing to import offers no Import");
  assert.match(dupOnly, /Investments → Cash/);
});

test("the pasted-price review: holdings, the rate, left-out reasons, a big change flagged, text escaped (#265)", async () => {
  const { pricePastePanelHtml } = await import("../src/components/pricepaste.js");
  const asset = { what: "Fund <x>", person: "Sam" };
  const data = { household: {}, fx: { price: 1.55, was: 1.5 }, benchmarks: [{ symbol: "IDX", date: "now", price: 40 }],
    updates: [{ symbol: "EXA", price: 80, big: true, holdings: [{ asset, what: "Fund <x>", person: "Sam", market: "ASX", was: 50, change: 0.6 }] }],
    leftOut: [{ line: 3, symbol: "<B>", reason: 'no holding with this "ticker"' }] };
  const html = pricePastePanelHtml({ data, status: "review", note: "" });
  assert.match(html, /3 prices to update<\/b> · 1 left out/);
  assert.match(html, /Update 3 prices/);
  assert.match(html, /Fund &lt;x&gt; · Sam \(ASX\)/);
  assert.match(html, /\+60% · check/);
  assert.match(html, /USD → AUD exchange rate/);
  assert.match(html, /Benchmark, today/);
  assert.match(html, /Line 3 \(&lt;B&gt;\): no holding with this &quot;ticker&quot;/);
  assert.ok(!/<x>|<B>/.test(html));
  assert.match(pricePastePanelHtml({ data, status: "unsaved", note: "" }), /Not saved — no prices were changed[\s\S]*>Try again</);
  const none = pricePastePanelHtml({ data: { household: {}, fx: null, benchmarks: [], updates: [], leftOut: data.leftOut }, status: "review", note: "" });
  assert.match(none, /Nothing to update/);
  assert.ok(!/data-price-review-confirm/.test(none));
  assert.equal(pricePastePanelHtml(null), "");
});

test("the take-home for a Needs target: every state in words, the scenario's name escaped, no NaN (#389)", async () => {
  const { needsTargetCompareHtml, needsTargetLinesHtml, needsTargetFieldHtml } = await import("../src/components/needstarget.js");
  const { needsTargetFor } = await import("../src/calc/needstarget.js");
  const was = state.needsTarget; state.needsTarget = 50;
  try {
    const html = needsTargetCompareHtml({ needs: 3000, income: 7000 }, { needs: 4200, income: 7000 }, 'Buy <b>"home"</b>');
    assert.match(html, /Take-home for Essentials at 50%/);
    assert.match(html, /Within 50% — no more take-home needed/);
    assert.match(html, /\$8,400\/mo take-home — \$1,400\/mo more, 20% above today’s|\$8,400\/mo take-home — \$1,400\/mo more, 20% above today&#39;s/);
    assert.match(html, /needs \$1,400\/mo more take-home than today to keep Essentials at 50%/);
    assert.ok(!html.includes('<b>"home"</b>') && html.includes("Buy &lt;b&gt;&quot;home&quot;&lt;/b&gt;"), "the scenario's name is escaped");
    assert.match(html, /a pay rise before tax would have to be larger/);
    assert.match(needsTargetLinesHtml(needsTargetFor({ needs: 9000, income: 6000 }, 50)), /\$3,000\/mo more than the whole take-home/);
    assert.match(needsTargetLinesHtml(needsTargetFor({ needs: 3000, income: 0 }, 50)), /No take-home in a normal month/);
    assert.match(needsTargetLinesHtml(needsTargetFor({ needs: 0, income: 5000 }, 50)), /Nothing is marked Essential/);
    const field = needsTargetFieldHtml("needsTargetX");
    assert.match(field, /<label class="field-label" for="needsTargetX">Essentials at most/);
    assert.match(field, /data-needs-target/);
    assert.match(field, /value="50"/);
    for(const h of [html, needsTargetLinesHtml(needsTargetFor({}, 50))]) assert.ok(!/NaN|Infinity|undefined/.test(h), h);
  } finally { state.needsTarget = was; }
});

test("the guided Year in review: a verdict and a way there per section, empty ones say what fills them, links stay plain (#396)", async () => {
  const { yearReviewSectionsHtml } = await import("../src/components/reports.js");
  const sections = [
    { key: "money", title: "Where the money went", tone: "good", verdict: 'Kept <b>"all"</b>', detail: "d", go: "expenses/spending", label: "Go to Spending →" },
    { key: "goals", title: "Goals", tone: "empty", empty: "No savings goals yet.", go: "plan/goals", label: "Set a goal →" },
    { key: "checking", title: "Worth checking", tone: "info", verdict: "Official places.", links: [{ label: "Unclaimed <x>", detail: "d", url: "https://moneysmart.gov.au/find-unclaimed-money" }] }
  ];
  const html = yearReviewSectionsHtml(sections);
  assert.match(html, /<h3 id="yr-money">Where the money went <span class="yr-tone">On track<\/span><\/h3>/);
  assert.ok(html.includes('Kept &lt;b&gt;&quot;all&quot;&lt;/b&gt;'), "a verdict is text");
  assert.match(html, /data-go="expenses\/spending">Go to Spending →/);
  assert.match(html, /class="ledger-note empty-state yr-empty"[^>]*>No savings goals yet\. <button type="button" class="link-btn empty-state-go" data-go="plan\/goals">Set a goal →/);
  assert.match(html, /<a href="https:\/\/moneysmart\.gov\.au\/find-unclaimed-money" target="_blank" rel="noopener noreferrer">Unclaimed &lt;x&gt;<\/a>/);
  const print = yearReviewSectionsHtml(sections, true);
  assert.ok(!/<button/.test(print), "no buttons in print");
});

test("how the year adds up: in, spending, interest, kept, where it went, unaccounted and what's missing (#397)", async () => {
  const { reconcileHtml } = await import("../src/components/reports.js");
  const r = { moneyIn: 96000, spending: { needs: 18000, wants: 12000, other: 0, total: 30000 }, interest: { total: 12000, charged: 12000, modelled: 0, fees: 0, repaymentsAsSpending: false },
    kept: 54000, moves: [{ key: "cash", label: "Cash and savings", amount: 15000 }, { key: "loans", label: "Loans paid down", amount: -2000 }], accounted: 13000, unaccounted: 41000,
    missing: { balances: ['Card <b>"A"</b> — no balances recorded, so its change isn\'t known'], months: [{ ym: "2025-10", label: "October 2025" }] }, complete: false };
  const html = reconcileHtml(r);
  assert.match(html, /<details class="yr-recon"><summary>How it adds up<\/summary>/);
  assert.match(html, /Spending \(Essentials \$18,000 · Lifestyle \$12,000\)<\/dt><dd>−\$30,000/);
  assert.match(html, /Loan interest and fees \(as the bank charged\)<\/dt><dd>−\$12,000/);
  assert.match(html, /Kept<\/dt><dd>\+\$54,000/);
  assert.match(html, /Loans paid down<\/dt><dd>−\$2,000/);
  assert.match(html, /yr-recon-gap"><dt>Unaccounted<\/dt><dd>\+\$41,000/);
  assert.match(html, /Card &lt;b&gt;&quot;A&quot;&lt;\/b&gt;/);
  assert.match(html, /Nothing logged in October 2025/);
  assert.ok(!/<details/.test(reconcileHtml(r, true)), "open in print");
  assert.match(reconcileHtml(Object.assign({}, r, { unaccounted: 100, complete: true, missing: { balances: [], months: [] } })), /account for what was kept, within rounding[\s\S]*Every month has something logged/);
  assert.match(reconcileHtml(Object.assign({}, r, { interest: { total: 0, repaymentsAsSpending: true } })), /logged as spending here, so their interest is already in Spending/);
  assert.equal(reconcileHtml(null), "");
});

test("savings account vs offset: the best offset's worth, each account against it, a missing rate with a way there (#398)", async () => {
  const { offsetCompareHtml } = await import("../src/components/reports.js");
  const c = { best: { name: "Home <b>loan</b>", rate: 6, effective: 6, deductible: false }, accounts: [{ name: "Joint saver", balance: 20000, rate: 5, afterTax: 3.3, holder: "", yearly: 660 }],
    lines: [{ name: "Joint saver", balance: 20000, savingsYearly: 660, offsetYearly: 1200, gain: 540 }], missing: ["Everyday"] };
  const html = offsetCompareHtml(c);
  assert.match(html, /Home &lt;b&gt;loan&lt;\/b&gt;&#39;s offset saves 6% a year — the loan&#39;s full rate/);
  assert.match(html, /Joint saver \(\$20,000\) earns 5%, 3\.3% after the household&#39;s tax: about \$660 a year\. In the offset it would save about \$1,200 — \$540 a year more\./);
  assert.match(html, /No interest rate on Everyday[\s\S]*data-go="accounts">Go to Bank accounts →/);
  assert.match(html, /Redraw isn't counted as cash/);
  assert.match(offsetCompareHtml(Object.assign({}, c, { best: { name: "Investment loan", rate: 6.5, effective: 3.9, deductible: true } })), /after tax — Investment loan is an investment loan/);
  assert.ok(!/<button/.test(offsetCompareHtml(c, true)));
  assert.equal(offsetCompareHtml(null), "");
});

test("next year's plan: closed, then drafts with their fields, status, the shared surplus and save (#399)", async () => {
  const { nextYearPlanSectionHtml } = await import("../src/components/nextyearplan.js");
  const today = "2026-08-15";
  const closed = nextYearPlanSectionHtml({ open: false, drafts: [] }, null, null, today);
  assert.match(closed, /data-yr-section="plan"/);
  assert.match(closed, /<button type="button" class="btn btn-sm" data-plan-start>Make a plan for FY26\/27<\/button>/);
  const ui = { open: true, drafts: [
    { id: "p1", kind: "save", name: 'Trip <b>"x"</b>', amount: 3000, account: "Saver", by: "2027-06-30" },
    { id: "p2", kind: "debt", account: "", by: "2027-06-30" }
  ] };
  const plan = { rows: [
    { id: "p1", status: "partial", needed: 300, given: 120, current: 0, target: 3000, by: "2027-06-30", reach: "2028-11" },
    { id: "p2", status: "problem", problem: "Choose the card or loan." }
  ], surplus: 120, used: 120, left: 0 };
  const html = nextYearPlanSectionHtml(ui, { monthly: 120, planned: 400, actual: 120, basis: "actual" }, plan, today);
  assert.ok(html.includes('value="Trip &lt;b&gt;&quot;x&quot;&lt;/b&gt;"'), "a typed name is escaped");
  assert.match(html, /what was actually kept last year, which is less than the budget&#39;s \$400 a month/);
  assert.match(html, /Part fits<\/span> Needs \$300 a month to get there by 30 Jun 2027 — \$120 a month fits, which gets there around November 2028\./);
  assert.match(html, /Incomplete<\/span> Choose the card or loan\./);
  assert.match(html, /data-plan-move="-1" data-plan-id="p1" disabled/);
  assert.match(html, /class="btn btn-sm btn-danger" data-plan-remove="p2"/);
  assert.match(html, /<button type="button" class="btn btn-sm" data-plan-save>Save this goal<\/button>/);
  assert.ok(!/\d{4}-\d{2}-\d{2}</.test(html.replace(/value="[^"]*"/g, "")), "no raw dates in text");
});

test("next year's plan in the month review: each goal against the plan, its forecast and how to catch up (#400)", async () => {
  const { planProgressHtml, planCheckInPrefHtml } = await import("../src/components/planprogress.js");
  const behind = { id: "g1", name: 'Trip <b>"x"</b>', status: "behind", target: 12000, by: "2027-08-01", planned: 1000, planYear: "FY26/27", yearEnd: "2027-06-30",
    from: "2026-08-01", fromYearStart: false, start: 0, actual: 1500, expected: 3000, gap: -1500, pace: 500, forecast: 5483, planAtYearEnd: 10967,
    adjust: { monthly: 1166.67, extra: 166.67, reach: "2028-08" }, stale: ["Saver"], problem: "" };
  const card = { id: "g2", name: "Pay off Card A", status: "on-track", target: 0, by: "2027-02-01", planned: 300, planYear: "FY26/27", yearEnd: "2027-06-30",
    from: "2026-07-01", fromYearStart: true, start: -1800, actual: -900, expected: -900, gap: 0, pace: 300, forecast: 0, planAtYearEnd: 0, adjust: null, stale: [], problem: "" };
  const none = { id: "g3", name: "Car", status: "no-data", stale: [], problem: "No balance for Old account." };
  const html = planProgressHtml({ goals: [behind, card, none], behind: 1, noData: 1, stale: 1, attention: true });
  assert.ok(html.includes("Trip &lt;b&gt;&quot;x&quot;&lt;/b&gt;"), "a goal's name is text");
  assert.match(html, /1 of 3 planned goals is behind\./);
  assert.match(html, /should be \$3,000 by now — it&#39;s \$1,500, \$1,500 short\. Measured from when the plan was saved, 1 Aug 2026, at \$1,000 a month\./);
  assert.match(html, /To catch up: put \$1,167 a month toward it from now \(\$167 more than planned\) to land on 1 Aug 2027 — or at the pace so far it gets there around August 2028\./);
  assert.match(html, /The balance of Saver hasn&#39;t been updated in over six weeks/);
  assert.match(html, /should be \$900 owed by now — it&#39;s \$900 owed\. Measured from the plan year&#39;s start, 1 Jul 2026/);
  assert.match(html, /Can&#39;t tell yet<\/span><\/div><p class="pp-line">No balance for Old account\./);
  assert.match(html, /data-mr-go="accounts"/);
  assert.ok(!/\d{4}-\d{2}-\d{2}/.test(html), "no raw dates");
  const empty = planProgressHtml({ goals: [], behind: 0, noData: 0, stale: 0, attention: false });
  assert.match(empty, /empty-state/); assert.match(empty, /data-go="plan\/goals"/);
  assert.match(planCheckInPrefHtml(), /<input type="checkbox" data-plan-checkin> Check next year's plan each month/);
});

import { stackBarHtml, progressBarHtml } from "../src/lib/bars.js";
test("pictures before words: a stacked bar names every part, folds the many into Other, and says itself in words", () => {
  const h = stackBarHtml([{ label: "Housing", value: 2000 }, { label: "Food <&>", value: 1000 }, { label: "Left over", value: 1000, tone: "good" }], { label: "A month" });
  assert.match(h, /role="img" aria-label="A month: Housing \$2,000 \(50%\), Food &lt;&amp;&gt; \$1,000 \(25%\), Left over \$1,000 \(25%\)"/);
  assert.match(h, /class="vbar-seg series-color-0" style="width:50.00%"/);
  assert.match(h, /class="vbar-seg tone-good"/, "a part with a tone takes it, not a series colour");
  assert.equal((h.match(/<li>/g) || []).length, 3, "every part is in the legend");
  const many = stackBarHtml([1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => ({ label: "C" + i, value: i * 10 })).concat([{ label: "Left", value: 5, tone: "good" }]), { keep: ["Left"] });
  assert.equal((many.match(/series-color-/g) || []).length / 2, 6, "at most six series colours, the rest is Other");
  assert.match(many, /Other/); assert.match(many, /Left/);
  assert.equal(stackBarHtml([], {}), "", "nothing to draw, nothing drawn");
  const p = progressBarHtml(9000, 6000, { label: "Cash", tone: "good", max: 13000, marks: [{ at: 3000, label: "3 mo" }, { at: 6000, label: "6 mo" }, { at: 12000, label: "12 mo" }] });
  assert.match(p, /aria-label="Cash: \$9,000 of \$6,000; marks at 3 mo, 6 mo, 12 mo"/);
  assert.equal((p.match(/vprog-mark is-met/g) || []).length, 2, "the marks passed are marked as met");
});

test("a category is one colour everywhere: a bar's category part, a report's category bar and a trend row take its colour", async () => {
  const { categoryColorClass } = await import("../src/lib/caticons.js");
  const groceries = categoryColorClass("Groceries");
  const h = stackBarHtml([{ label: "Groceries", value: 600, cat: groceries }, { label: "Housing", value: 2000, cat: categoryColorClass("Housing") }], { label: "Essentials" });
  assert.match(h, new RegExp('class="vbar-seg ' + groceries + ' is-cat"'), "the segment takes the category's colour");
  assert.match(h, new RegExp('class="vbar-dot ' + groceries + ' is-cat"'), "and so does its legend dot");
  assert.doesNotMatch(h, /series-color-/, "no series colour where every part is a category");
  const many = stackBarHtml([1, 2, 3, 4, 5, 6, 7, 8].map(i => ({ label: "C" + i, value: i * 10, cat: "cat-c-" + i })), {});
  assert.match(many, /title="Other[^"]*"/); assert.match(many, /vbar-seg cat-c-9 is-cat[^>]*title="Other/, "categories folded together take the neutral colour");
  const { reportChartHtml } = await import("../src/lib/reportcharts.js");
  const chart = reportChartHtml({ type: "bars", items: [{ label: "Groceries", value: 500, cat: groceries }, { label: "Odd", value: 100, cat: "x\" onload=\"" }] });
  assert.match(chart, new RegExp('class="rc-bar is-cat ' + groceries + '"'));
  assert.match(chart, /<rect[^>]*class="rc-bar"><title>Odd/, "only a cat-c-N class is ever written");
});

test("Plan → Scenarios compares every scenario's normal month on one scale", async () => {
  const { scenarioCompareHtml } = await import("../src/components/dashboard.js");
  const h = scenarioCompareHtml();
  if(state.scenarios.length < 2) assert.equal(h, "");
  else { assert.match(h, /Saved in a normal month/); assert.equal((h.match(/class="sc-compare-track" role="img"/g) || []).length, state.scenarios.length); }
});

test("Trim: lines spent above the budget beside those budgeted above it, a name escaped, one set-all for both", async () => {
  const { trimHtml } = await import("../src/components/trim.js");
  const row = (id, what, planned, actual) => ({ id, what, freq: "Monthly", planned, actual, gap: Math.abs(actual - planned), suggested: Math.round(actual / 12) });
  const r = { months: 12, over: [row("a", "Going out", 2400, 240)], overYearly: 2160, under: [row("b", "Fern Café <b>", 6000, 10800)], underYearly: 4800, flexible: [], wants: [], duplicates: [] };
  const html = trimHtml(r, "", "2026-11-20");
  assert.match(html, /Spent above the budget — \$4,800 a year/);
  assert.match(html, /Fern Café &lt;b/);
  assert.match(html, /data-trim-set="b" data-trim-to="900"/);
  assert.match(html, /Set all 2 to what you spend/);
  assert.equal(trimHtml(Object.assign({}, r, { under: [] }), "", "2026-11-20").includes("Spent above"), false);
});

test("Simplify budget: preview changes and escape line names", async () => {
  const { budgetSimplification } = await import("../src/calc/simplifybudget.js");
  const { simplifyBudgetHtml } = await import("../src/components/simplifybudget.js");
  const base = { amount:60, freq:"Monthly", classification:"Wants" };
  const sample = { shared:[{ ...base,id:"one",what:"Books <b>" },{ ...base,id:"two",what:"Games & ideas" }], transactions:[] };
  const draft = { mode:"combine",ids:["one","two"],name:"Books & games",amount:100 };
  const html = simplifyBudgetHtml(budgetSimplification(sample,draft,"2026-11-03"),draft,500);
  assert.match(html,/Books &lt;b/);
  assert.match(html,/Books &amp; games/);
  assert.match(html,/\$500\.00\/mo → \$520\.00\/mo/);
  assert.match(html,/Apply combination/);
});

test("budget pickers distinguish an old line from its same-name replacement",()=>{
  const previous = state.shared;
  try {
    state.shared = [{id:"oldbooks",what:"Books",classification:"Wants",endDate:"2026-10-31",budgetReplacement:"newbooks"},
      {id:"newbooks",what:"Books",classification:"Wants",startDate:"2026-11-01"}];
    assert.match(budgetLineOptgroupsHtml("oldbooks"),/value="oldbooks" selected>Books · ended 31 Oct 2026/);
    assert.ok(!quickLogChipOrder("2026-11-02").some(l=>l.id==="oldbooks"));
    assert.ok(quickLogChipOrder("2026-10-30").some(l=>l.id==="oldbooks"));
  } finally { state.shared = previous; }
});

test("Tidy up: a misfiled purchase with Move / It's right, a line's shops, an open shop's move and Needs/Wants, names escaped", async () => {
  const { tidyHtml, tidyUi, tidyMarkerHtml } = await import("../src/components/tidy.js");
  const wasShared = state.shared, wasTx = state.transactions;
  try {
    state.shared = [
      { id: "lp", what: "Biscuit <i>", category: "Pets", classification: "Needs", amount: 100, freq: "Monthly" },
      { id: "lh", what: "Home & garden", category: "Home", classification: "Wants", amount: 50, freq: "Monthly" }
    ];
    state.transactions = [
      { id: "x1", date: "2026-11-02", what: "Petshop One", amount: 40, linkedExpenseId: "lp" },
      { id: "x2", date: "2026-11-03", what: "Fern Toys \"x\"", amount: 25, linkedExpenseId: "lp", classification: "Wants" },
      { id: "x3", date: "2026-11-04", what: "Corner Vet", amount: 90, linkedExpenseId: "lp" }
    ];
    const strays = [{ id: "hardware co|lp", key: "hardware co", label: "Hardware <Co>", fromLineId: "lp", toLineId: "lh", txIds: ["x9"], count: 1, total: 30, mainCount: 5 }];
    let h = tidyHtml(strays, "2026-11-20");
    assert.match(h, /Hardware &lt;Co&gt;/);
    assert.match(h, /1 purchase on Biscuit &lt;i&gt; · your other 5 are on Home &amp; garden/);
    assert.match(h, /data-tidy-move="hardware co\|lp">Move to Home &amp; garden/);
    assert.match(h, /data-tidy-ok="hardware co\|lp"/);
    assert.match(h, /Choose a line…/);
    assert.match(tidyHtml([], "2026-11-20"), /data-empty="done"/, "nothing misfiled says so, with nothing to do");
    Object.assign(tidyUi, { lineId: "lp", openKey: "fern toys x", picked: { x2: true }, moveTo: "__new", newName: "", newClass: "Wants", teach: true });
    h = tidyHtml([], "2026-11-20");
    assert.match(h, /3 shops · the line counts as Essential, 1 purchase as Lifestyle/);
    assert.match(h, /data-tidy-shop="fern toys x" aria-expanded="true"/);
    assert.match(h, /Fern Toys &quot;x&quot;/);
    assert.match(h, /data-tidy-new-name/);
    assert.match(h, /File Fern Toys &quot;x&quot; there from future statements too/);
    assert.match(h, /data-tidy-class="Wants"/);
    assert.match(h, /As the line \(Essential\)/);
    const moveTo = h.slice(h.indexOf("data-tidy-to"), h.indexOf("</select>", h.indexOf("data-tidy-to")));
    assert.doesNotMatch(moveTo, /<option value="lp"/, "the line itself isn't a place to move to");
    assert.match(moveTo, /value="__new" selected>\+ A new line…/);
    assert.equal(tidyMarkerHtml("lp", { lp: 2 }).includes("2 to checks"), false);
    assert.match(tidyMarkerHtml("lp", { lp: 2 }), /2 to check</);
    assert.equal(tidyMarkerHtml("lh", { lp: 2 }), "");
  } finally {
    state.shared = wasShared; state.transactions = wasTx;
    Object.assign(tidyUi, { lineId: "", openKey: null, picked: {}, moveTo: "", newName: "" });
  }
});

test("Budget home: what's left for Lifestyle, the pace in words, the inbox, what's due, the pots, money in; names escaped", async () => {
  const { budgetSplitHtml, budgetSplitUi } = await import("../src/components/budgetsplit.js");
  const split = { essential: { planned: 6800, spent: 5900 }, lifestyle: { planned: 2700, spent: 2060 }, other: { planned: 0, spent: 4000 },
    setAside: { planned: 2200, essential: 200, lifestyle: 2000 }, total: 11700, lifestyleLeft: 640 };
  const pace = { days: 30, day: 23, planned: 2700, spent: 2060, left: 640, daysLeft: 7, perDay: 91.43, byDay: Array.from({ length: 23 }, (_, i) => 90 * (i + 1)), projected: 2687, diff: 13, status: "on" };
  const card = { id: "c1", kind: "misfiled", label: "Looks misfiled", title: "Hardware <Co>, $103, is on Pet", body: "Your other 10 visits there are on Home & garden.",
    facts: [["On", "Pet"], ["Usually", "Home & garden"]], yes: { label: "Move to Home & garden", act: {} }, no: { label: "It's right", act: {} } };
  const m = { ym: "2026-11", today: "2026-11-23", lines: 27, split, pace, inbox: [card, Object.assign({}, card, { id: "c2", title: "Second" })],
    upcoming: [{ id: "b", what: "Rent & <co>", due: "2026-11-25", days: 2, amount: 1620 }],
    pots: [{ line: { id: "t", what: "Trips <b>", classification: "Wants" }, pot: { monthly: 1700, balance: 4200, short: false } }, { line: { id: "c", what: "Car upkeep", classification: "Needs" }, pot: { monthly: 200, balance: -120, short: true } }],
    summary: { income: 22000, bills: 6800, spending: 2700, savings: 12500, other: 0 },
    essentials: { share: 6800 / 22000, target: 50, state: "met", more: 0, cover: 0 } };
  budgetSplitUi.inboxOpen = false;
  let h = budgetSplitHtml(m);
  assert.match(h, /Left for Lifestyle/);
  assert.match(h, /<b class="">\$640<\/b><span>≈ \$91 a day for 7 days/);
  assert.match(h, /role="img" aria-label="Lifestyle spending this month: \$2,060 by day 23 of 30/);
  assert.match(h, /bh-pace-words good">Right on pace/);
  // V4 improvements: the Essentials share leads the hero, and the plan is
  // Income, Bills, Spending, Savings — the old plan rows and the Money-in
  // button said the same totals a second time, so they are gone.
  assert.match(h, /Essentials are <b>30.9%<\/b> of take-home/);
  assert.match(h, /inside your 50% target/);
  assert.match(h, /data-go="expenses\/income"[^>]*aria-label="Income, \$22,000 a month take-home\. Open Income"/);
  assert.match(h, /Bills <small>Essentials<\/small><\/span><b>\$6,800<small>\/mo<\/small><\/b>/);
  assert.match(h, /Spending <small>Lifestyle<\/small><\/span><b>\$2,700<small>\/mo<\/small><\/b>/);
  assert.match(h, /Savings <small>what a normal month leaves<\/small><\/span><b>\$12,500<small>\/mo<\/small><\/b>/);
  assert.doesNotMatch(h, /Money plan|A month leaves|Money in this month/);
  assert.match(h, /Also spent this month on no budget line: <b>\$4,000<\/b>/);
  assert.match(h, /data-inbox-toggle aria-expanded="false"[^>]*>.*2 to look at<\/b><small>Tidy up/);
  assert.doesNotMatch(h, /data-inbox-yes/, "the inbox opens on a tap");
  assert.match(h, /Wed 25<\/span><span class="bh-due-what">Rent &amp; &lt;co&gt;/);
  assert.match(h, /Trips &lt;b&gt;<\/span><b class="">\$4,200<\/b><small>Lifestyle · \$1,700\/mo/);
  assert.match(h, /<b class="over">\$120 short<\/b>/);
  budgetSplitUi.inboxOpen = true;
  h = budgetSplitHtml(m);
  assert.match(h, /aria-expanded="true"/);
  assert.match(h, /Hardware &lt;Co&gt;, \$103, is on Pet/);
  assert.match(h, /data-inbox-yes="c1">Move to Home &amp; garden/);
  assert.match(h, /data-inbox-no="c1">It&#39;s right|data-inbox-no="c1">It's right/);
  assert.match(h, /data-inbox-later="c1"/);
  assert.match(h, /data-review-jump="allSuggestions"/);
  assert.match(budgetSplitHtml(Object.assign({}, m, { lines: 0 })), /No budget lines yet[^<]*<button[^>]*data-empty-scroll="#sharedGroups"/);
  assert.match(budgetSplitHtml(Object.assign({}, m, { pace: Object.assign({}, pace, { status: "over", diff: -300, left: -50 }) })), /At this pace, about \$300 over by the 30th/);
  assert.match(h, /<section class="bh-hero" aria-label="This month"><div class="bh-band">/);

  const notices = [
    { id: "budget:2026-11", type: "budget", group: "todo", label: "Urgent", title: "Over <b> budget", detail: "Spending > plan" },
    { id: "budgetsuggest:2:abc", type: "budgetsuggest", group: "todo", label: "Reminder", title: "Two lines" },
    { id: "wants", kind: "info", group: "know", label: "Worth knowing", title: "Lifestyle spending", detail: "Dining & travel" }
  ];
  const inbox = m.inbox.concat(Object.assign({}, card, { id: "c3" }), Object.assign({}, card, { id: "c4", kind: "drift" }));
  const withNotices = budgetSplitHtml(Object.assign({}, m, { inbox, notices }));
  // MO-19: the "Checks" group is retitled "Worth knowing".
  assert.match(withNotices, /7 to look at<\/b><small>Tidy up · Pip suggests · Worth knowing/);
  assert.match(withNotices, /Tidy up <span>3<\/span>/);
  assert.match(withNotices, /<h3 id="budgetReview-suggestions"><span class="pip-avatar" aria-hidden="true"><\/span>Pip suggests <span>2<\/span>/);
  assert.match(withNotices, /Worth knowing <span>2<\/span>/);
  assert.equal((withNotices.match(/data-review-row=/g) || []).length, 7);
  assert.match(withNotices, /Show 1 more tidy item<\/span>/);
  assert.match(withNotices, /Over &lt;b&gt; budget/);
  assert.match(withNotices, /data-review-jump="historyBudgetCard" data-review-read="budgetsuggest:2:abc"/);
  assert.match(withNotices, /data-notice-dismiss="wants" aria-label="Dismiss: Lifestyle spending"/);
  assert.doesNotMatch(withNotices, /data-attn-line/);
  assert.match(budgetSplitHtml(Object.assign({}, m, { lines: 0, inbox: [], notices })), /3 to look at/);
  assert.match(budgetSplitHtml(Object.assign({}, m, { inbox: [] })), /All clear.*nothing to look at/);
  const files = budgetSplitHtml(Object.assign({}, m, { inbox:[], receiptInbox:[{
    id:"example-inbox", name:"Receipt <example>.pdf", receipts:[{ added:"2026-11-02" }]
  }] }));
  assert.match(files, /Needs filing <span>1<\/span>/);
  assert.match(files, /Receipt &lt;example&gt;\.pdf/);
  assert.match(files, /data-receipt-inbox-review="example-inbox"/);
  budgetSplitUi.inboxOpen = false;
});

test("Tidy up inside a line: the purchases its marker counts, with Move and It's right, names escaped; nothing for a tidy line", async () => {
  const { tidyStraysForLineHtml } = await import("../src/components/tidy.js");
  const wasShared = state.shared, wasTx = state.transactions;
  try {
    state.shared = [{ id: "lp", what: "Biscuit", classification: "Needs", amount: 100, freq: "Monthly" }, { id: "lh", what: "Home & <garden>", classification: "Wants", amount: 50, freq: "Monthly" }];
    state.transactions = [{ id: "x9", date: "2026-09-20", amount: 30, linkedExpenseId: "lp" }];
    const list = [{ id: "hardware co|lp", key: "hardware co", label: "Hardware \"Co\"", fromLineId: "lp", toLineId: "lh", txIds: ["x9"], count: 1, total: 30, mainCount: 5 }];
    const h = tidyStraysForLineHtml("lp", list);
    assert.match(h, /1 purchase here usually goes on another line/);
    assert.match(h, /Hardware &quot;Co&quot;<\/b> <small>20 Sep 2026 \$30\.00 · your other 5 are on Home &amp; &lt;garden&gt;/);
    assert.match(h, /data-tidy-row-move="hardware co\|lp">Move to Home &amp; &lt;garden&gt;/);
    assert.match(h, /data-tidy-row-ok="hardware co\|lp"/);
    assert.equal(tidyStraysForLineHtml("lh", list), "");
  } finally { state.shared = wasShared; state.transactions = wasTx; }
});

test("Adjust the plan: far lines with Use typical, a pick shown in the plan, the effect before Save; names escaped", async () => {
  const { adjustHtml, adjustUi } = await import("../src/components/adjustplan.js");
  const rows = [{ id: "s", what: "Online <shopping>", classification: "Wants", irregular: false, freq: "Monthly", planMonthly: 250, typical: 530, months: 12, far: true, diff: 280, amount: 530, note: "over the plan 11 of 12 months" },
    { id: "f", what: "Card fee", classification: "Needs", irregular: false, freq: "Monthly", planMonthly: 150, typical: 0, months: 12, far: true, diff: -150, amount: 0, note: "nothing logged in 12 months — paid somewhere else?" },
    { id: "g", what: "Groceries", classification: "Needs", irregular: false, freq: "Weekly", planMonthly: 1300, typical: 1300, months: 12, far: false, diff: 0, amount: 300, note: "spent in 12 of 12 months" }];
  Object.assign(adjustUi, { picked: {}, filter: "far" });
  let h = adjustHtml({ rows, left: 5000 });
  assert.match(h, /Far from typical <span>2<\/span>/);
  assert.match(h, /Online &lt;shopping&gt; <small>· Lifestyle/);
  assert.match(h, /data-adjust-pick="s" aria-pressed="false">Use \$530\/mo/);
  assert.match(h, /data-adjust-pick="f" aria-pressed="false">Make it \$0/);
  assert.doesNotMatch(h, /Groceries/);
  assert.match(h, /data-adjust-save disabled>Pick a line to change/);
  adjustUi.picked = { s: true };
  h = adjustHtml({ rows, left: 5000 });
  assert.match(h, /Plan <b class="ap-new">\$530\/mo/);
  assert.match(h, /\+\$280\/mo/);
  assert.match(h, /\$5,000 → \$4,720/);
  assert.match(h, /data-adjust-save>Save 1 change/);
  adjustUi.filter = "all";
  assert.match(adjustHtml({ rows, left: 5000 }), /Groceries <small>· Essential<\/small><\/span><span class="ap-same">on plan/);
  Object.assign(adjustUi, { picked: {}, filter: "far" });
  assert.match(adjustHtml({ rows: [rows[2]], left: null }), /data-empty="done"/);
});

// November 2026: property money — a transaction's What it's for, a property's Money tab, the settlement check, beside Transactions.
test("property money: What it's for, a property's Money, the settlement check and the aside build from data", async function(){
  const pmv = await import("../src/components/propertymoney.js");
  const pm = await import("../src/calc/propertymoney.js");
  var st = { purchases: [{ id: "b1", what: "1 Example St", kind: "PPOR", price: 800000, deposit: 60000, settlementDate: "2027-01-15", costs: [{ id: "bp", what: "Building & pest inspection", amount: 0, kind: "purchase" }] }],
    properties: [{ id: "ip1", what: "2 Sample Rd", kind: "IP", expenses: [{ id: "rep", what: "Repairs", amount: 500, freq: "Yearly" }], income: [], loans: [], ownership: {}, pmFee: { percent: 0, flat: 0 } }],
    shared: [{ id: "rent", what: "Rent", amount: 1800, freq: "Monthly" }],
    transactions: [{ id: "t1", date: "2026-11-09", amount: 500, what: "Building & pest report", account: "Card A" }, { id: "t2", date: "2026-11-02", amount: 300, what: "Plumber", linkedExpenseId: "rep" }],
    incomeLog: [], tidyOk: {}, accounts: [] };
  pmv.txForUi.mode[0] = "prop"; pmv.txForUi.prop = { 0: "b1" };
  var html = pmv.txForHtml(st.transactions[0], 0, '<select class="tx-link field-control"></select>', st);
  assert.match(html, /data-tx-for="prop"/);
  assert.match(html, /data-tx-cost="deposit"[^>]*>Deposit <span>\$60,000<\/span>/);
  pm.linkTransaction(st, st.transactions[0], { type: "purchase", id: "b1", cost: "bp" });
  html = pmv.txForHtml(st.transactions[0], 0, "", st);
  assert.match(html, /Marks Building &amp; pest inspection paid on the 1 Example St purchase/);
  assert.match(pmv.propertySubHtml(st.transactions[1], st), /pm-chip is-ip.*2 Sample Rd.*Repairs/);
  var money = pmv.propertyMoneyHtml(st.properties[0], st, "2026-11-23");
  assert.match(money, /This financial year so far/);
  assert.match(money, /Claimable this year so far/);
  const invoice = { id:"proof", name:"Invoice <Example>.pdf", size:500 };
  const property = { ...st.properties[0], purchaseBills:[{ id:"legal", what:"Conveyancing", amount:900,
    receipts:[invoice, { id:"invoice-photo", name:"Example invoice.jpg" }] }],
    purchaseInvoices:[{ id:"inspection", what:"Inspection", amount:300, receipts:[{ ...invoice, id:"inspection-proof" }] }] };
  const invoices = pmv.propertyMoneyHtml(property, st, "2026-11-23");
  assert.match(invoices, /Purchase bills after settlement.*Conveyancing.*\$900 remaining.*Invoice &lt;Example&gt;\.pdf/);
  assert.match(invoices, /data-purchase-invoice-read="proof"[^>]+Read details for Invoice &lt;Example&gt;\.pdf/);
  assert.match(invoices, /data-purchase-invoice-read="invoice-photo"[^>]+Read details for Example invoice\.jpg/);
  assert.match(invoices, /Purchase invoices.*Inspection.*data-rc-open="inspection-proof"/);
  assert.doesNotMatch(invoices, /data-purchase-invoice-read="inspection-proof"/);
  var f = { costs: [{ id: "bp", what: "Building & pest inspection", amount: 500, kind: "purchase" }], borrowed: 740000, lender: null, paidSoFar: 60500, cashNeeded: 30000 };
  var sheet = pmv.settlementSheetHtml(pm.purchaseFromTransactions(st, st.purchases[0]).purchase, st, [{ ref: "shared:0", what: "Rent", last: "2026-11-01" }], f);
  assert.match(sheet, /Cost base<\/span><b>\$800,500/);
  assert.match(sheet, /data-settle-endrent="shared:0" checked/);
  const purchase = { ...st.purchases[0], costs:[{ id:"bp", what:"Building & pest inspection", amount:1200, kind:"purchase" }] };
  const { purchaseFigures } = await import("../src/calc/purchase.js");
  const partPaid = purchaseFigures(pm.purchaseFromTransactions(st, purchase).purchase, "2026-11-23", null);
  const partialSheet = pmv.settlementSheetHtml(purchase, st, [], partPaid);
  assert.match(partialSheet, /Building &amp; pest inspection<small class="is-tx">1 transaction · 9 Nov · \$700 remaining<\/small><\/span><b>\$1,200/);
  assert.match(pmv.propertyAsideHtml(st, "2026-11-23", function(){ return f; }), /\$60,500 paid <small>of \$90,500/);
  assert.match(pmv.costTransactionsHtml(st, st.purchases[0], "bp"), /data-buy-unlink="0"/);
  [html, money, sheet, partialSheet].forEach(function(h){ assert.doesNotMatch(h, /undefined|NaN/); });
  pmv.txForUi.mode = {}; pmv.txForUi.prop = {};
});

test("Spending history compares the same days with the same scope as the report", async function(){
  const r = await import("../src/components/reports.js");
  const keep = { tx: state.transactions, shared: state.shared, key: r.reportShown.key, frame: { ...r.reportFrame } };
  try {
    state.shared = [{ id: "g", what: "Groceries", category: "Groceries", amount: 1000, freq: "Monthly" }];
    state.transactions = ["2026-08", "2026-09", "2026-10", "2026-11"].flatMap(ym => [
      { id: ym, date: ym + "-05", amount: ym === "2026-11" ? 120 : 80, linkedExpenseId: "g", account: "Everyday" },
      { id: ym + "-late", date: ym + "-29", amount: 200, linkedExpenseId: "g", account: "Everyday" }
    ]);
    state.transactions.push({ id: "one", date: "2026-11-12", amount: 5000, what: "Sample one-off", account: "Everyday" },
      { id: "other", date: "2026-11-12", amount: 3000, linkedExpenseId: "g", account: "Other account" });
    r.useReportFrame("categories", { range: "custom", from: "2026-11-04", to: "2026-11-23", scope: "budget", account: "Everyday", group: "category" });
    const html = r.reportsPageHtml(r.reportOpts("2026-12-01"));
    assert.match(html, /Six-month history/);
    assert.match(html, /\$120<\/b> spent in Nov by the 23rd/);
    assert.match(html, /50% more<\/b> than your usual \$80 by then/);
    assert.match(html, /Clear filter: Account: Everyday/);
    assert.doesNotMatch(html, /5,000|3,000|undefined|NaN/);
  } finally {
    state.transactions = keep.tx; state.shared = keep.shared; r.reportShown.key = keep.key; Object.assign(r.reportFrame, keep.frame);
  }
});

// Round 1, board 2: a budget line's two questions are answer cards — real radios with the field's class, a line under each.
test("a budget line's editor asks Is it essential? and When does it get spent? as answer cards", async function(){
  const { modernPlainRowHtml } = await import("../src/lib/ledger-table.js");
  var html = modernPlainRowHtml({ id: "l1", what: "Trips", amount: 1700, freq: "Monthly", classification: "Wants", irregular: true }, 0, "shared", { 0: true },
    { fieldScope: "budget", showClass: true, showDone: true, categories: [] });
  assert.match(html, /field-pills is-cards/);
  assert.match(html, /class="pill-input f-class"[^>]*value="Wants" checked><span><b>Lifestyle<\/b><small>Chosen, could cut<\/small>/);
  assert.match(html, /class="pill-input f-irregular"[^>]*value="setaside" checked><span><b>Set aside<\/b><small>Lumpy — \$1,700 a month goes into a pot/);
  assert.match(html, /Where it shows:<\/b> Set aside · Lifestyle — in its own pot/);
  assert.doesNotMatch(html, /<select[^>]*f-class|<select[^>]*f-irregular|undefined|NaN/);
});

// The Property, Tax and Settings review (November 2026).
test("a return's labels by name, its year-on-year in plain ink, a moment in the app's style", async function(){
  const { deductionName } = await import("../src/constants.js");
  const { fmtDateTime } = await import("../src/lib/format.js");
  assert.equal(deductionName("D5"), "Other work-related (D5)");
  assert.equal(deductionName("D15"), "Other deductions (e.g. income protection) (D15)");
  assert.equal(deductionName("X9"), "X9");
  assert.equal(fmtDateTime("2026-11-23T21:00:00"), "23 Nov, 9:00 pm");
  assert.equal(fmtDateTime("not a date"), "not a date");
});

// November 2026: a day in the net worth history can be fixed, and one out of line with its neighbours is flagged.
test("net worth history: newest first, each day editable or removable, a spike flagged, today followed", async function(){
  const { nwHistoryHtml } = await import("../src/components/nwhistory.js");
  const { historyOutliers, setHistoryValue, removeHistoryDay, putBackHistoryDay } = await import("../src/calc/nwauto.js");
  const log = [{ date: "2026-11-10", value: 100000, auto: true }, { date: "2026-11-11", value: 130000, auto: true }, { date: "2026-11-12", value: 101000, auto: true }, { date: "2026-11-14", value: 102000, auto: true }];
  assert.deepEqual(Object.keys(historyOutliers(log)), ["2026-11-11"]);
  const html = nwHistoryHtml(log, "2026-11-14");
  assert.match(html, /<b>1 day out of line<\/b>/);
  assert.ok(html.indexOf('data-nwh-date="2026-11-14"') < html.indexOf('data-nwh-date="2026-11-10"'), "newest first");
  assert.match(html, /class="nwh-row is-odd" data-nwh-date="2026-11-11">[\s\S]*?out of line with the days either side[\s\S]*?data-nwh-value="2026-11-11" value="130,000"/);
  assert.match(html, /data-nwh-date="2026-11-14">[\s\S]*?today — follows your balances[\s\S]*?<b class="nwh-amt">\$102,000<\/b>/);
  assert.doesNotMatch(html, /data-nwh-remove="2026-11-14"/, "today's reading isn't removed by hand");
  assert.match(html, /data-nwh-remove="2026-11-10">Remove<span class="visually-hidden">/);
  assert.ok(setHistoryValue(log, "2026-11-11", 100500));
  assert.deepEqual(log[1], { date: "2026-11-11", value: 100500, edited: true });
  assert.deepEqual(Object.keys(historyOutliers(log)), []);
  const gone = removeHistoryDay(log, "2026-11-10");
  assert.equal(log.length, 3);
  assert.ok(putBackHistoryDay(log, gone));
  assert.equal(log[0].date, "2026-11-10");
  assert.match(nwHistoryHtml([], "2026-11-14"), /Nothing recorded yet/);
});

// The follow-up review of first-run setup and the bank import (November 2026).
test("setup: an unnamed payer is You, amounts read with commas; a transfer to an account not in the app yet is offered", async function(){
  const { setupAmount, setupPersonName } = await import("../src/calc/firstrun.js");
  const { newTransferAccountName } = await import("../src/components/bank-import.js");
  assert.equal(setupAmount("75,000"), 75000);
  assert.equal(setupAmount("$1,200.50"), 1200.5);
  assert.ok(isNaN(setupAmount("abc")));
  assert.equal(setupPersonName({ name: "", pay: "75,000" }, 0), "You");
  assert.equal(setupPersonName({ name: "", pay: "60000" }, 1), "Partner");
  assert.equal(setupPersonName({ name: "  Alex ", pay: "" }, 0), "Alex");
  assert.equal(setupPersonName({ name: "", pay: "" }, 0), "", "nobody without a name or pay");
  assert.equal(newTransferAccountName("TRANSFER TO SAVINGS"), "Savings");
  assert.equal(newTransferAccountName("Transfer from bonus saver"), "Bonus Saver");
  assert.equal(newTransferAccountName("INTERNET TRANSFER 12345"), "Other account");
});

// T-1: Today warns about the balance ahead when the rent lives in the home block — the
// low-balance card used to read shared lines only, so it stayed silent while the account
// went under on rent.
test("Today: Balance ahead counts rent from the home block", async function(){
  const { setState, migrateState } = await import("../src/state.js");
  const { homeSummaryHtml } = await import("../src/components/home.js");
  var keep = state;
  try {
    setState(migrateState({
      scenarios: ["Renting"], baselineScenario: "Renting", scenarioModel: 2,
      assets: [{ id: "c1", what: "Everyday", category: "Cash", amount: 5000, history: [{ date: "2026-12-11", value: 5000 }] }],
      accounts: [{ id: "a1", name: "Everyday", type: "everyday", link: "asset:c1", buffer: 1000 }],
      home: { Renting: [{ id: "rent", what: "Rent", amount: 620, freq: "Weekly", account: "Everyday" }] },
      shared: [], transactions: [], incomeLog: [], income: []
    }));
    var rentId = state.home.Renting[0].id;
    for(var d = new Date(2026, 8, 3); d <= new Date(2026, 11, 10); d.setDate(d.getDate() + 7)){
      state.transactions.push({ date: d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"), what: "Rent", amount: 620, account: "Everyday", linkedExpenseId: rentId });
    }
    var html = homeSummaryHtml("2026-12-11", { netWorth: 5000, todos: [], know: false });
    assert.match(html, /data-home-card="lowbal"/);
    assert.match(html, /Everyday dips under \$1,000 on/);
    assert.match(html, /lowest −\$3,060 on/);
  } finally { setState(keep); }
});

// V4 slice 2: the provenance sheet and its quiet affordance — figure, as-of, tagged
// rows, used-in chips, one primary (Ask Pip); user text escaped.
test("provenance sheet: figure, tagged rows, used-in chips, Ask Pip", async () => {
  const { provenanceSheetHtml, whyButtonHtml } = await import("../src/components/provenance.js");
  const { keptProvenance } = await import("../src/calc/provenance.js");
  const model = keptProvenance({ window: { start: "2025-07-01", end: "2026-06-30", label: "FY25/26" }, today: "2026-12-12",
    reconcile: { moneyIn: 1000, spending: { needs: 100, wants: 50, other: 0, total: 150 },
      interest: { total: 0, charged: 0, modelled: 0, fees: 0, repaymentsAsSpending: false },
      kept: 850, missing: { balances: [], months: [] }, complete: true } });
  const html = provenanceSheetHtml(model);
  assert.match(html, /class="review-backdrop" data-prov-backdrop/);
  assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="provTitle"/);
  assert.match(html, /<p class="prov-value">\$850<\/p>/);
  assert.match(html, /prov-tag-logged">logged</);
  assert.match(html, /data-prov-go="reports\/review">Reports/);
  assert.equal((html.match(/btn-primary/g) || []).length, 1);
  assert.match(html, /data-prov-pip>Ask Pip about this/);
  assert.ok(!/NaN|Infinity|undefined/.test(html), html);
  const why = whyButtonHtml("kept", 'Kept <b>"x"</b>');
  assert.match(why, /data-why="kept"/);
  assert.match(why, /aria-label="Why this number\? Kept &lt;b&gt;&quot;x&quot;&lt;\/b&gt;"/);
  assert.ok(!why.includes("<b>"), "a label is text");
});

// V4 slice 3: "Ask about this" — visible words, an accessible name saying about what,
// the context question carried in data-ask-pip, user text escaped.
test("ask Pip button: context question, named, escaped", async () => {
  const { askPipButtonHtml } = await import("../src/components/askpip.js");
  const html = askPipButtonHtml('How much is left for Groceries "x" this month?', 'Groceries <b>"x"</b>');
  assert.match(html, /class="ask-pip-btn"/);
  assert.match(html, /data-ask-pip="How much is left for Groceries &quot;x&quot; this month\?"/);
  assert.match(html, /aria-label="Ask Pip about Groceries &lt;b&gt;&quot;x&quot;&lt;\/b&gt;"/);
  assert.match(html, />Ask Pip<\/button>/);
  assert.ok(!html.includes("<b>"), "a label is text");
});

// V4 declutter: one glance-fold pattern (header states the figure, detail one
// tap down, remembered per device), show-all for long lists, and no Ask Pip
// pill on account rows — a balance already shown needs no explaining.
test("glance fold and show-all render; account rows carry no Ask Pip", async () => {
  const { glanceFoldHtml, showAllFoldHtml } = await import("../src/components/glancefold.js");
  const fold = glanceFoldHtml({ id: "testFold", title: "Where <you> stand", summary: "Net worth $1", body: "<p>detail</p>" });
  assert.match(fold, /<details class="ledger glance-fold" id="testFold" data-remember-fold data-glance-fold>/);
  assert.match(fold, /Where &lt;you&gt; stand/);
  assert.match(fold, /glance-fold-summary">Net worth \$1</);
  assert.ok(!fold.includes(" open>"), "folded by default");
  const open = glanceFoldHtml({ id: "testFoldOpen", title: "Goals", body: "x", open: true });
  assert.match(open, /data-glance-fold open>/);
  const all = showAllFoldHtml("<ul><li>rest</li></ul>", 9, 3);
  assert.match(all, /Show all \(9\)/);
  assert.match(all, /Show fewer/);
  assert.equal(showAllFoldHtml("", 3, 3), "");
  const { setState, migrateState } = await import("../src/state.js");
  const { demoHousehold } = await import("../src/calc/demo.js");
  const { netWorthPageHtml } = await import("../src/components/networth.js");
  const keep = state;
  try {
    setState(migrateState(demoHousehold("2026-12-12")));
    const html = netWorthPageHtml();
    assert.ok(!html.includes("data-ask-pip"), "no Ask Pip on account rows");
    assert.match(html, /data-why="networth"/, "net worth keeps its Why?");
    // V4 declutter 2: one compact filter select, groups as index-row folds
    // closed by default — no chip rows, no peeking account lists.
    assert.match(html, /data-nw-filter-select/, "one compact filter control");
    assert.ok(!html.includes("nw-chip"), "no filter chips");
    assert.match(html, /<details class="nw-group" id="nwGroup-cash" data-remember-fold>/, "group fold closed by default");
  } finally { setState(keep); }
});

test("scenario mode bar and delta cards render in mode, nothing out of it", async () => {
  const { setState, migrateState } = await import("../src/state.js");
  const { demoHousehold } = await import("../src/calc/demo.js");
  const { enterScenarioMode, exitScenarioMode } = await import("../src/calc/scenariomode.js");
  const { scenarioModeBarHtml, scenarioDeltaHtml } = await import("../src/components/scenariomode.js");
  const keep = state;
  try {
    setState(migrateState(demoHousehold("2026-12-12")));
    assert.equal(scenarioModeBarHtml(), "");
    assert.equal(scenarioDeltaHtml("money", "2026-12-12"), "");
    enterScenarioMode("Buy a house");
    const bar = scenarioModeBarHtml();
    assert.match(bar, /Viewing: <b>Buy a house<\/b>/);
    assert.match(bar, /data-scenario-mode-exit/);
    for (const surface of ["money", "tax", "plan", "accounts"]) {
      const html = scenarioDeltaHtml(surface, "2026-12-12");
      assert.match(html, /Renting → Buy a house/, surface);
      assert.doesNotMatch(html, /NaN|undefined/, surface);
    }
    assert.match(scenarioDeltaHtml("money", "2026-12-12"), /Essentials share/);
    assert.match(scenarioDeltaHtml("money", "2026-12-12"), /data-scenario-delta-apply/);
    assert.match(scenarioDeltaHtml("tax", "2026-12-12"), /At lodgement/);
    assert.match(scenarioDeltaHtml("plan", "2026-12-12"), /Cash lowest/);
    assert.match(scenarioDeltaHtml("accounts", "2026-12-12"), /Net worth in 10 years/);
    exitScenarioMode();
    assert.equal(scenarioDeltaHtml("plan", "2026-12-12"), "");
  } finally { setState(keep); }
});
