import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { MIGRATION_STEPS, migrateState } from "../src/state.js";
import { demoHousehold } from "../src/calc/demo.js";

// v3.203.2 (item 235a): each migration step, from the shape before it. Invented data throughout.
const step = n => MIGRATION_STEPS[n - 1];
const run = (n, s) => { step(n).run(s); return s; };
const clone = o => JSON.parse(JSON.stringify(o));

test("the steps are numbered 1, 2, 3… in order, each named, and each has a test here", function(){
  MIGRATION_STEPS.forEach(function(st, i){ assert.equal(st.n, i + 1); assert.ok(st.name && typeof st.run === "function"); });
  const src = fs.readFileSync(new URL(import.meta.url), "utf8");
  MIGRATION_STEPS.forEach(function(st){ assert.ok(src.indexOf('test("step ' + st.n + ':') !== -1, "no test for step " + st.n); });
});

test("running every step twice changes nothing the second time", function(){
  [{}, demoHousehold("2026-10-15"), { income: [{ what: "Pay", amount: 1 }], properties: [{ what: "1 Example St", acquisitionCosts: 500 }] }].forEach(function(input){
    const once = migrateState(clone(input));
    const twice = migrateState(clone(once));
    assert.deepEqual(twice, once);
  });
});

test("step 1: income rows get a super mode from the old flag, and an id", function(){
  const s = run(1, { income: [{ what: "Pay A", superIncluded: true }, { what: "Pay B" }, { what: "Net", syntheticNetFor: "x" }] });
  assert.equal(s.income[0].superMode, "Included");
  assert.equal(s.income[1].superMode, "On top");
  assert.ok(s.income[0].id && s.income[1].id);
  assert.equal(s.income[2].id, undefined, "a synthetic row is found another way");
});

test("step 2: scenarios come from the home blocks; the baseline goes first; home rows get ids", function(){
  const s = run(2, { home: { "Buy": [{ what: "Loan" }, { what: "Rates" }], "Rent": [] }, activeScenario: "Rent" });
  assert.deepEqual(s.scenarios, ["Rent", "Buy"]);
  assert.equal(s.baselineScenario, "Rent");
  assert.equal(s.home.Buy[0].id, "homeLoanRow");
  assert.ok(s.home.Buy[1].id);
  const empty = run(2, {});
  assert.deepEqual(empty.scenarios, ["Renting"]);
  assert.ok(Array.isArray(empty.home.Renting));
});

test("step 3: each scenario gets purchase settings, with older ones filled in", function(){
  const s = run(3, { scenarios: ["A", "B"], purchase: { A: { rate: 6.1 } } });
  assert.equal(s.purchase.A.repaymentType, "PI");
  assert.equal(s.purchase.A.ioRate, 6.1);
  assert.equal(s.purchase.A.lmiCapitalized, false);
  assert.equal(s.purchase.B.enabled, false);
});

test("step 4: each scenario gets invest settings; investing turns buying off", function(){
  const s = run(4, { scenarios: ["A"], purchase: { A: { enabled: true } }, invest: { A: { enabled: true, assetType: "nonsense" } } });
  assert.equal(s.invest.A.contributionMode, "auto");
  assert.ok(s.invest.A.assetType && s.invest.A.assetType !== "nonsense");
  assert.equal(s.purchase.A.enabled, false);
});

test("step 5: debts, saved reports and life events become tidy lists", function(){
  const s = run(5, { debts: [{ what: "Card" }], savedReports: [{ key: "cashflow" }, {}], lifeEvents: [{ kind: "baby" }, { what: "no kind" }] });
  assert.equal(s.debts[0].balance, 0);
  assert.equal(s.savedReports.length, 1);
  assert.equal(s.lifeEvents.length, 1);
  assert.ok(s.lifeEvents[0].id);
});

test("step 6: budget lines get ids and timing, and the lists and maps exist", function(){
  const s = run(6, { shared: [{ what: "Groceries", amount: 300, freq: "Monthly" }], taxYears: [], budgetGroupsCollapsed: "x" });
  assert.ok(s.shared[0].id);
  assert.equal(s.shared[0].deductible, false);
  assert.deepEqual(s.transactions, []);
  assert.deepEqual(s.taxYears, {});
  assert.deepEqual(s.budgetGroupsCollapsed, {});
});

test("step 7: empty transfers and rules that can't fire go; automatic payments get ids and answers", function(){
  const s = run(7, { transfers: [{ date: "2026-01-02", amount: 50 }, { date: "2026-01-03", amount: 0 }], importRules: [{ match: "fern", category: "Eating out" }, { match: "", category: "x" }, { match: "z" }],
    autoPayments: [{ from: "A", to: "B" }, null], dependants: "2.7" });
  assert.equal(s.transfers.length, 1);
  assert.ok(s.transfers[0].id);
  assert.equal(s.importRules.length, 1);
  assert.equal(s.autoPayments.length, 1);
  assert.deepEqual(s.autoPayments[0].answers, {});
  assert.equal(s.dependants, 2);
});

test("step 8: budget preferences default to grouped by type, the financial year", function(){
  const s = run(8, { budgetGroupBy: "colour", yearBasis: "weird", setupDismissed: "yes" });
  assert.equal(s.budgetGroupBy, "type");
  assert.equal(s.yearBasis, "financial");
  assert.equal(s.setupDismissed, false);
  assert.deepEqual(s.rollover, {});
  assert.equal(run(8, { yearBasis: "calendar" }).yearBasis, "calendar");
});

test("step 9: categories seed the defaults, drop blanks, and take in every name a line uses", function(){
  const s = run(9, { shared: [{ what: "Fern Café", category: "Coffee" }, { what: "x", category: 3 }], home: {}, properties: [] });
  assert.ok(s.categories.length > 1);
  assert.ok(s.categories.indexOf("Coffee") !== -1);
  assert.equal(s.shared[1].category, "");
  const kept = run(9, { categories: ["Mine", "", 4], shared: [], home: {}, properties: [] });
  assert.deepEqual(kept.categories, ["Mine"]);
});

test("step 10: accounts get ids, and every account name a row uses is registered", function(){
  const s = run(10, { accounts: [{ name: "Bank One Everyday", type: "everyday" }], income: [{ account: "Bank One Everyday" }], shared: [{ account: "Card A" }], properties: [] });
  assert.ok(s.accounts[0].id);
  assert.equal(s.accounts[0].statementStartDay, 1);
  assert.deepEqual(s.accounts.map(a => a.name), ["Bank One Everyday", "Card A"]);
});

test("step 11: ages unknown until told, preservation age 60, an empty net worth log", function(){
  const s = run(11, {});
  assert.deepEqual(s.fire, { currentAge: null, retireAge: null, preservationAge: 60 });
  assert.equal(s.projectionReference, null);
  assert.deepEqual(s.netWorthLog, []);
});

test("step 12: share holdings are normalised; other assets left alone", function(){
  const s = run(12, { assets: [{ category: "Shares", what: "Fund A", amount: 1000 }, { category: "Cash", what: "Savings", amount: 5 }] });
  assert.equal(s.assets[1].amount, 5);
  assert.ok(s.assets[0] && typeof s.assets[0] === "object");
});

test("step 13: projection settings filled in; income growth follows inflation", function(){
  const s = run(13, { projection: { horizonYears: 30, inflationRate: 2.5 } });
  assert.equal(s.projection.incomeGrowthRate, 2.5);
  assert.equal(s.projection.rateShockPct, 0);
  assert.equal(s.projection.realTerms, true);
  assert.equal(s.projection.investVolatility, 12);
  assert.equal(run(13, {}).projection.horizonYears, 20);
});

test("step 14: tax settings never assume cover or family thresholds", function(){
  const s = run(14, { tax: {} });
  assert.equal(s.tax.privateHospitalCover, false);
  assert.equal(s.tax.familyThresholds, false);
  assert.equal(s.tax.sgRate, null);
  assert.equal(run(14, {}).tax.sgRate, null);
  assert.equal(run(14, { tax: { sgRate: 0 } }).tax.sgRate, 0);
  assert.equal(run(14, { tax: { sgRate: 11.5 } }).tax.sgRate, 11.5);
  assert.deepEqual(s.tax.settings, {});
});

test("step 15: the rest of the settings, notes and logs exist; receipt files are never kept", function(){
  const s = run(15, { receiptFiles: { a: 1 }, trips: [{ from: "2026-01-01" }, {}], savingsGoals: [{ name: "Trip", target: -5 }, 3], projection: {} });
  assert.equal(s.receiptFiles, undefined);
  assert.equal(s.trips.length, 1);
  assert.equal(s.savingsGoals.length, 1);
  assert.equal(s.savingsGoals[0].target, 0);
  assert.ok(s.savingsGoals[0].id);
  assert.equal(s.benchmark.symbol, "IOZ");
  assert.equal(s.autoPrices.on, true);
  assert.equal(s.projection.source, "plan");
  assert.deepEqual(s.incomeLog, []);
});

test("step 16: income rows get salary sacrifice and pay-day fields, unset", function(){
  const s = run(16, { income: [{ what: "Pay", amount: 1 }] });
  assert.equal(s.income[0].sacrificeMode, "none");
  assert.equal(s.income[0].payDay, null);
  assert.equal(s.income[0].payAnchor, "");
});

test("step 17: properties get every list and setting; a lump-sum cost becomes a row", function(){
  const s = run(17, { properties: [{ what: "1 Example St", kind: "Unit", acquisitionCosts: 12000, loans: [{ balance: 300000 }], expenses: [{ what: "Rates" }] }] });
  const p = s.properties[0];
  assert.equal(p.kind, "IP");
  assert.equal(p.acquisitionCosts.length, 1);
  assert.equal(p.acquisitionCosts[0].amount, 12000);
  assert.equal(p.loans[0].repaymentType, "PI");
  assert.equal(p.loans[0].termYears, 30);
  assert.ok(p.expenses[0].id);
  assert.equal(p.sectionsCollapsed.loans, true);
  assert.deepEqual(p.ownership, {});
  assert.deepEqual(run(17, { properties: [{ acquisitionCosts: 0 }] }).properties[0].acquisitionCosts, []);
});

test("step 18: once, the old portfolio-wide ownership goes onto each investment property", function(){
  const s = run(18, { tax: { ipOwnership: { Alex: 60, Sam: 40 } }, properties: [{ kind: "IP", ownership: {} }, { kind: "PPOR", ownership: {} }, { kind: "IP", ownership: { Sam: 100 } }] });
  assert.deepEqual(s.properties[0].ownership, { Alex: 60, Sam: 40 });
  assert.deepEqual(s.properties[1].ownership, {});
  assert.deepEqual(s.properties[2].ownership, { Sam: 100 });
  assert.equal(s.tax.ipOwnership, undefined);
  assert.equal(s.ipOwnershipPerProperty, true);
});

test("step 19: once, investment-property costs without a category get the investment property one", function(){
  const s = run(19, { categories: ["Food"], properties: [{ kind: "IP", expenses: [{ what: "Rates", category: "" }, { what: "Strata", category: "Mine" }] }] });
  assert.ok(s.properties[0].expenses[0].category);
  assert.equal(s.properties[0].expenses[1].category, "Mine");
  assert.equal(s.categories.length, 2);
  assert.equal(s.ipCategorySeeded, true);
  s.properties[0].expenses[0].category = "";
  run(19, s);
  assert.equal(s.properties[0].expenses[0].category, "", "cleared by hand, it stays cleared");
});

test("step 20: once, the old single investment property becomes a property with its rent and costs", function(){
  const s = run(20, { income: [{ id: "rentIncome", what: "Unit - Rent", amount: 500, freq: "Weekly", account: "Bank One" }],
    ip: [{ id: "pmFee6", what: "PM fee" }, { what: "Strata" }], properties: [], pmFee: { percent: 7 } });
  assert.equal(s.properties.length, 1);
  assert.equal(s.properties[0].what, "Unit");
  assert.equal(s.properties[0].income[0].amount, 500);
  assert.deepEqual(s.properties[0].expenses.map(e => e.what), ["Strata", "PM fee"]);
  assert.equal(s.properties[0].pmFee.percent, 7);
  assert.deepEqual(s.income, []);
  assert.equal(s.propertiesMigratedFromIp, true);
});

test("step 21: once, property assets become properties", function(){
  // It says so in a toast — a page this test doesn't have, so a stand-in for the few calls it makes.
  const el = () => ({ appendChild(){}, classList: { add(){}, remove(){} }, remove(){} });
  const keep = [globalThis.document, globalThis.requestAnimationFrame];
  globalThis.document = { getElementById: el, createElement: el }; globalThis.requestAnimationFrame = function(){};
  let s;
  try { s = run(21, { assets: [{ category: "Property", what: "Unit", amount: 400000 }, { category: "Cash", amount: 5 }], properties: [] }); }
  finally { globalThis.document = keep[0]; globalThis.requestAnimationFrame = keep[1]; }
  assert.equal(s.properties.length, 1);
  assert.equal(s.properties[0].value, 400000);
  assert.equal(s.assets.length, 1);
  assert.equal(s.assetPropertiesMigrated, true);
});

test("step 22: scenarios as sealed sandboxes — a map of changes, an old per-row amount moved in", function(){
  const s = run(22, { scenarios: ["Today", "Bigger"], baselineScenario: "Today", home: { Today: [], Bigger: [] }, purchase: {}, invest: {},
    shared: [{ id: "g", what: "Groceries", amount: 800, freq: "Monthly", scenarioOverrides: { Bigger: 950 } }], income: [], properties: [] });
  assert.ok(s.scenarioChanges && typeof s.scenarioChanges === "object");
  assert.ok(!s.shared[0].scenarioOverrides, "nothing per scenario left on the row");
  assert.ok((s.scenarioChanges.Bigger || []).some(c => c.kind === "amount" && c.rowId === "g" && c.amount === 950));
});

test("step 23: every account link gets the account's id; goals, saved views and statements follow", function(){
  const s = run(23, {
    accounts: [{ id: "a1", name: "Bank One Everyday", type: "everyday" }, { id: "a2", name: "Card A", type: "credit", autoPayFrom: "Bank One Everyday" }],
    shared: [{ what: "Groceries", account: "Card A" }, { what: "Gym", account: "Gone Bank" }], income: [], transactions: [{ account: "Bank One Everyday" }],
    transfers: [{ from: "Bank One Everyday", to: "Card A", amount: 5, date: "2026-01-01" }], autoPayments: [], importRules: [{ match: "fern", account: "Card A", transferAccount: "" }],
    savingsGoals: [{ name: "Trip", accounts: ["Bank One Everyday", "Gone Bank"] }], txViews: [{ name: "v", filter: { account: "Card A" } }],
    monthReviews: { "2026-10": { statements: { "Card A": 812.5 } } }, home: {}, properties: [] });
  assert.equal(s.shared[0].accountId, "a2");
  assert.equal(s.shared[1].accountId, undefined, "no account of that name: the name stays, unlinked");
  assert.equal(s.shared[1].account, "Gone Bank");
  assert.equal(s.transactions[0].accountId, "a1");
  assert.deepEqual([s.transfers[0].fromId, s.transfers[0].toId], ["a1", "a2"]);
  assert.equal(s.accounts[1].autoPayFromId, "a1");
  assert.equal(s.importRules[0].accountId, "a2");
  assert.deepEqual(s.savingsGoals[0].accountIds, ["a1"]);
  assert.equal(s.txViews[0].filter.accountId, "a2");
  assert.deepEqual(s.monthReviews["2026-10"].statementsById, { a2: 812.5 });
  // Linked, a row's kept name follows the account.
  s.accounts[1].name = "Card B";
  run(23, s);
  assert.equal(s.shared[0].account, "Card B");
});

test("step 24: every property loan gets a list of the bank's charges; one it has is kept", function(){
  const kept = [{ id: "c1", date: "2026-07-31", amount: 100, kind: "interest", what: "Interest charge" }];
  const s = run(24, { properties: [{ loans: [{ id: "L1" }, { id: "L2", charges: kept }] }, { what: "No loans" }] });
  assert.deepEqual(s.properties[0].loans[0].charges, []);
  assert.equal(s.properties[0].loans[1].charges, kept);
  assert.deepEqual(run(24, {}), {});
});

test("step 25: a place for the RBA cash rate — null until read; a read one is kept, a broken one cleared", function(){
  assert.equal(run(25, {}).cashRate, null);
  const kept = { rate: 4.85, effective: "2026-11-04", previous: 4.6, change: 0.25, seen: null, readOn: "2026-11-05" };
  assert.equal(run(25, { cashRate: kept }).cashRate, kept);
  assert.equal(run(25, { cashRate: [4.85] }).cashRate, null);
});

test("step 26: a purchase's default government fee rows follow its state and price; a typed one stays the person's", function(){
  const s = run(26, { purchase: {
    A: { state: "NSW", otherCosts: [{ what: "Transfer Fee", amount: 154 }, { what: "Mortgage Registration Fee", amount: 154 }, { what: "Conveyancing / Legal Fees", amount: 1800 }] },
    B: { state: "VIC", otherCosts: [{ what: "Transfer Fee", amount: 2100 }, { what: "Mortgage Registration Fee", amount: 118.3 }] },
    C: null } });
  assert.deepEqual(s.purchase.A.otherCosts.map(c => c.fee || null), ["transfer", "mortgage", null]);
  assert.deepEqual(s.purchase.B.otherCosts.map(c => c.fee || null), [null, "mortgage"], "a fee someone typed in is kept as theirs");
  assert.deepEqual(run(26, {}), {});
});

test("step 27: a place for the observations put away; a kept one stays, anything that isn't a title goes", function(){
  assert.deepEqual(run(27, {}).noticesDismissed, {});
  assert.deepEqual(run(27, { noticesDismissed: ["wants"] }).noticesDismissed, {});
  const s = run(27, { noticesDismissed: { wants: "Wants were 18% of spending", "payg:Alex": "", broken: 3 } });
  assert.deepEqual(s.noticesDismissed, { wants: "Wants were 18% of spending" });
});

test("step 28: a target share of take-home for Needs — 50 when there's none or it isn't 1–100; a set one stays", function(){
  assert.equal(run(28, {}).needsTarget, 50);
  assert.equal(run(28, { needsTarget: 60 }).needsTarget, 60);
  assert.equal(run(28, { needsTarget: "45" }).needsTarget, 45);
  [0, -5, 101, "x", null].forEach(function(bad){ assert.equal(run(28, { needsTarget: bad }).needsTarget, 50, String(bad)); });
});

test("step 29: a cash account's interest rate — a rate from 0 to 25 stays, anything else is dropped", function(){
  const s = run(29, { assets: [{ what: "A", category: "Cash", interestRate: "4.5" }, { what: "B", category: "Cash", interestRate: 40 }, { what: "C", category: "Cash", interestRate: "" }, { what: "D", category: "Cash", interestRate: null }, { what: "E", category: "Cash" }, { what: "F", category: "Cash", interestRate: 0 }] });
  assert.deepEqual(s.assets.map(a => a.interestRate), [4.5, undefined, undefined, undefined, undefined, 0]);
  assert.ok(!("interestRate" in s.assets[1]) && !("interestRate" in s.assets[4]));
});

test("step 30: a planned goal's monthly amount and year — kept when they read, dropped when they don't", function(){
  const s = run(30, { savingsGoals: [{ id: "a", plannedMonthly: "250", planYear: "FY26/27" }, { id: "b", plannedMonthly: -5, planYear: 2026 }, { id: "c" }, { id: "d", plannedMonthly: null, planYear: "" }] });
  assert.deepEqual(s.savingsGoals.map(g => [g.plannedMonthly, g.planYear]), [[250, "FY26/27"], [undefined, undefined], [undefined, undefined], [undefined, undefined]]);
  assert.ok(!("plannedMonthly" in s.savingsGoals[1]) && !("planYear" in s.savingsGoals[3]));
});

test("step 31: where a planned goal started, and the plan check-in off unless it was turned on", function(){
  const s = run(31, { savingsGoals: [{ id: "a", planFrom: "2026-08-15", planStart: "-1200" }, { id: "b", planFrom: "15/08/2026", planStart: "x" }, { id: "c" }] });
  assert.deepEqual(s.savingsGoals.map(g => [g.planFrom, g.planStart]), [["2026-08-15", -1200], [undefined, undefined], [undefined, undefined]]);
  assert.ok(!("planFrom" in s.savingsGoals[1]) && !("planStart" in s.savingsGoals[1]));
  assert.equal(s.planCheckIn, false);
  assert.equal(run(31, { savingsGoals: [], planCheckIn: true }).planCheckIn, true);
  assert.equal(run(31, { savingsGoals: [], planCheckIn: "yes" }).planCheckIn, false);
});

test("step 32: homes being bought — a list, its figures numbers, each cost with an id and whether it's paid", function(){
  assert.deepEqual(run(32, {}).purchases, []);
  assert.deepEqual(run(32, { purchases: "x" }).purchases, []);
  const s = run(32, { purchases: [null, { what: "1 Example St", price: "500000", deposit: -5, loanAmount: "", kind: "home", firstHome: "yes",
    costs: [{ what: "Conveyancer", amount: "1200", paid: true }, { what: "Stamp duty", auto: true }, "junk"] }] });
  assert.equal(s.purchases.length, 1);
  const p = s.purchases[0];
  assert.ok(p.id);
  assert.deepEqual([p.kind, p.price, p.deposit, p.loanAmount, p.firstHome], ["PPOR", 500000, "", "", false]);
  assert.deepEqual(p.costs.map(c => [c.what, c.amount, c.paid, !!c.auto, !!c.id]), [["Conveyancer", 1200, true, false, true], ["Stamp duty", 0, false, true, true]]);
  assert.equal(run(32, { purchases: [{ kind: "IP" }] }).purchases[0].kind, "IP");
});

test("step 33: archived scenarios — a list, each with a name, its overrides and includes as lists", function(){
  assert.deepEqual(run(33, {}).scenarioArchive, []);
  const s = run(33, { scenarioArchive: [null, { name: "" }, { name: "Buy a house", archivedOn: 5 }, "x"] });
  assert.equal(s.scenarioArchive.length, 1);
  assert.deepEqual([s.scenarioArchive[0].name, s.scenarioArchive[0].archivedOn, s.scenarioArchive[0].overrides, s.scenarioArchive[0].includedBy], ["Buy a house", "", [], []]);
});

test("step 34: a purchase cost's kind (by its name when it doesn't say), financed only for a loan cost, still to come", function(){
  const s = run(34, { purchases: [{ costs: [{ what: "Loan fees" }, { what: "Conveyancer", financed: true }, { what: "Low deposit fee / LMI", financed: true, tbc: "yes" }, { what: "Other", kind: "loan", tbc: true }] }, null] });
  assert.deepEqual(s.purchases[0].costs.map(c => [c.kind, c.financed, c.tbc]), [["loan", false, false], ["purchase", false, false], ["loan", true, false], ["loan", false, true]]);
  assert.doesNotThrow(() => run(34, {}));
});

test("step 35: a purchase's own Needs or Wants kept only when it's one of the two; tidy-up answers a map of pairs", function(){
  const s = run(35, { transactions: [{ id: "a", classification: "Wants" }, { id: "b", classification: "Needs" }, { id: "c", classification: "Savings" }, { id: "d" }, null], tidyOk: { "petshop one|l1": true, "bad": true, "x|l2": "yes" } });
  assert.deepEqual(s.transactions.slice(0, 4).map(t => t.classification), ["Wants", "Needs", undefined, undefined]);
  assert.ok(!("classification" in s.transactions[2]));
  assert.deepEqual(s.tidyOk, { "petshop one|l1": true });
  assert.deepEqual(run(35, {}).tidyOk, {});
  assert.deepEqual(run(35, { tidyOk: ["x"] }).tidyOk, {});
});

test("step 36: a pot's starting figure kept only with its day; neither alone", function(){
  const s = run(36, { shared: [{ id: "a", potStart: "1900", potFrom: "2026-01-01" }, { id: "b", potStart: 500 }, { id: "c", potFrom: "2026-01-01" }, { id: "d", potStart: "x", potFrom: "2026-01-01" }, { id: "e" }, null],
    home: { Renting: [{ id: "h", potStart: 10, potFrom: "1 Jan" }] } });
  assert.deepEqual(s.shared.slice(0, 5).map(l => [l.potStart, l.potFrom]), [[1900, "2026-01-01"], [undefined, undefined], [undefined, undefined], [undefined, undefined], [undefined, undefined]]);
  assert.ok(!("potStart" in s.shared[1]) && !("potFrom" in s.shared[2]));
  assert.ok(!("potStart" in s.home.Renting[0]));
  assert.doesNotThrow(() => run(36, {}));
});

test("step 37: a transaction's property, cost and cost name, and a line's property — strings, or gone", function(){
  const s = run(37, { transactions: [{ id: "a", forProperty: "buy1", forCost: "deposit" }, { id: "b", forProperty: "", forCost: "pc1", forWhat: "x" }, { id: "c", forProperty: "p1", forCost: 5, forWhat: "Deposit" }, { id: "d" }, null],
    shared: [{ id: "l1", propertyId: "p1" }, { id: "l2", propertyId: 3 }, { id: "l3" }] });
  assert.deepEqual(s.transactions.slice(0, 4).map(t => [t.forProperty, t.forCost, t.forWhat]), [["buy1", "deposit", undefined], [undefined, undefined, undefined], ["p1", undefined, "Deposit"], [undefined, undefined, undefined]]);
  assert.ok(!("forCost" in s.transactions[1]) && !("forWhat" in s.transactions[1]));
  assert.deepEqual(s.shared.map(l => l.propertyId), ["p1", undefined, undefined]);
  assert.ok(!("propertyId" in s.shared[1]));
  assert.doesNotThrow(() => run(37, {}));
});

test("step 38: a trip's budget and planned month; older trip spending answered yes; answers to a gone trip dropped", function(){
  const s = run(38, {
    trips: [{ id: "t1", name: "Coast", from: "2026-03-10", to: "2026-03-13", lineId: "trips", budget: "900", month: "2026-03" },
      { id: "t2", name: "Later", from: "", lineId: "trips", month: "2027-04", budget: -3 }, null],
    transactions: [{ id: "a", date: "2026-03-11", linkedExpenseId: "trips" }, { id: "b", date: "2026-03-20", linkedExpenseId: "trips" },
      { id: "c", date: "2026-03-11", linkedExpenseId: "cafe" }, { id: "d", trip: "gone", tripNo: 4 }, { id: "e", date: "2026-03-12", linkedExpenseId: "trips", tripNo: "t1" }, null]
  });
  assert.deepEqual([s.trips[0].budget, s.trips[0].month, s.trips[1].budget, s.trips[1].month], [900, undefined, 0, "2027-04"]);
  assert.deepEqual(s.transactions.slice(0, 5).map(t => [t.trip, t.tripNo]), [["t1", undefined], [undefined, undefined], [undefined, undefined], [undefined, undefined], [undefined, "t1"]]);
  assert.doesNotThrow(() => run(38, {}));
});

test("step 39: a saved furnishing estimate survives independently of the purchase", function(){
  var st = { purchases: [{id:"example", what:"Example home", furnishing:{budget:1000, spent:100}}] };
  run(39, st);
  run(39, st);
  assert.equal(st.projects.length, 1);
  st.purchases = [];
  assert.equal(st.projects[0].budget, 1000);
  assert.equal(st.projects[0].spent, 100);
});

test("step 40: a legacy age follows the saved profile, or the first named person", function(){
  const income = [{ incomeType: "Net", person: "Untracked" }, { incomeType: "Gross", person: "Alex" }, { incomeType: "Gross", person: "Sam" }];
  const selected = run(40, { income, fire: { currentAge: "41", person: "Sam", retireAge: 62 } });
  assert.deepEqual(selected.fire, { person: "Sam", retireAge: 62, planningAges: { Sam: 41 }, scenarioAgePerson: "Sam" });
  run(40, selected);
  assert.deepEqual(selected.fire.planningAges, { Sam: 41 });
  assert.deepEqual(run(40, { income, fire: { currentAge: 40 } }).fire.planningAges, { Alex: 40 });
  assert.deepEqual(run(40, { fire: { currentAge: 40 } }).fire.planningAges, { "": 40 });
  assert.deepEqual(run(40, { income, fire: { currentAge: 40, person: "Jordan" } }).fire.planningAges, { Jordan: 40 });
  assert.deepEqual(run(40, { fire: { currentAge: "" } }).fire, { planningAges: {} });
});

test("step 41: old households gain an empty event sharing list and valid saved splits stay put", function(){
  assert.deepEqual(run(41, {}).eventSharing, []);
  const group = { id:"weekend", people:[{id:"guest", name:"Sam"}],
    purchases:[{id:"expense", paidBy:"household", transactionId:"bank", shares:[{person:"household", cents:1}, {person:"guest", cents:1}]}] };
  assert.deepEqual(run(41, { eventSharing:[group, null, { id:"invalid", people:[null], purchases:[null] }] }).eventSharing,
    [group, { id:"invalid", people:[], purchases:[] }]);
});

test("step 42: shared events stay enabled and other event budgets require an opt-in", function(){
  const projects = [{id:"solo"}, {id:"people"}, {id:"hidden-people", splitWithFriends:false},
    {id:"history", splitWithFriends:false}, {id:"chosen", splitWithFriends:true}];
  const trips = [{id:"split"}];
  const data = { projects, trips, eventSharing:[
    { id:"people", people:[{name:"Sam"}], purchases:[] },
    { id:"hidden-people", people:[{name:"Sam"}], purchases:[] },
    { id:"split", people:[], purchases:[{}] }
  ], transfers:[{eventRepayment:{eventId:"history"}}] };
  run(42, data);
  assert.deepEqual(projects.map(event => event.splitWithFriends), [false, true, false, true, true]);
  assert.equal(trips[0].splitWithFriends, true);
  run(42, data);
  assert.deepEqual(projects.map(event => event.splitWithFriends), [false, true, false, true, true]);
});

test("step 43: preserves archive and forecast funding choices in older backups", function(){
  const item = { id:"item", paymentDate:"2026-12-15", paymentAccountId:"saver" };
  const project = { id:"project", archived:true, items:[item, { id:"other", paymentAccountId:17 }] };
  const result = run(43, { projects:[project], trips:[{ id:"trip", archived:"no" }],
    purchases:[{ id:"buy", settlementAccountId:"saver" }, { id:"older", settlementAccountId:"" }] });
  assert.deepEqual(result.projects, [{ id:"project", archived:true, items:[item, { id:"other" }] }]);
  assert.deepEqual(result.trips, [{ id:"trip" }]);
  assert.deepEqual(result.purchases, [{ id:"buy", settlementAccountId:"saver" }, { id:"older" }]);
});

test("step 44: statement comparison records are date- and account-scoped", function(){
  const valid = { date:"2026-10-31", balance:1600, opening:{ date:"2026-10-01", balance:2000 } };
  const data = { monthReviews:{ "2026-10":{
    statements:{ "Example Card":500 },
    bankStatements:{ acc:valid, wrongMonth:{ date:"2026-09-30", balance:0 },
      invalid:{ date:"2026-10-32", balance:0 }, badOpening:{date:"2026-10-12", balance:-50, opening:{date:"2026-10-16", balance:20}} }
  } } };
  assert.deepEqual(run(44,data).monthReviews["2026-10"], {
    statements:{ "Example Card":500 }, bankStatements:{acc:valid, badOpening:{date:"2026-10-12", balance:-50, opening:null}}
  });
});

test("step 45: keeps the manually paid deposit and validates optional reconciliation fields", function(){
  const manual = { id:"manual", deposit:20000, depositTarget:60000, depositFromTransactions:"yes", settlementStatementCash:-1 };
  const linked = { id:"linked", deposit:60000, depositTarget:60000, depositFromTransactions:true, settlementStatementCash:0 };
  const s = { purchases:[manual, linked], assets:[], properties:[{settlementStatementCash:5000}, {settlementStatementCash:"bad"}],
    transactions:[{ forProperty:"manual", forCost:"deposit", amount:10000 }, { forProperty:"linked", forCost:"deposit", amount:10000 }] };
  run(45, s);
  assert.deepEqual(manual, { id:"manual", deposit:20000, depositTarget:60000 });
  assert.equal(linked.deposit, 60000);
  assert.equal(linked.settlementStatementCash, 0);
  assert.deepEqual(s.assets.map(a => [a.depositFor, a.amount]), [["linked", 10000]]);
  assert.deepEqual(s.properties, [{settlementStatementCash:5000}, {}]);
  const once = JSON.stringify(s);
  run(45, s);
  assert.equal(JSON.stringify(s), once);
});

test("step 46: preserves carried bills and clears invalid dates and duplicate IDs", function(){
  const bills = [
    { id:"legal", what:"Conveyancing", amount:1200, dueDate:"2026-12-10", accountId:"bank" },
    { id:"legal", amount:100 },
    { id:"reg", amount:300, dueDate:"2026-12-32" },
    { id:"bad", amount:-20 }
  ];
  const s = run(46, { properties:[{}, { purchaseBills:bills }] });
  assert.deepEqual(s.properties, [{}, { purchaseBills:[bills[0],
    { id:"reg", what:"Purchase bill", amount:300, dueDate:"", accountId:"" }] }]);
  const once = JSON.stringify(s);
  run(46, s);
  assert.equal(JSON.stringify(s), once);
});

test("step 47: preserves pending, estimated, confirmed and zero invoice totals", function(){
  const s = { properties:[{ purchaseBills:[
    { id:"pending", amount:null, dueDate:"2026-12-09" },
    { id:"estimate", amount:1200, invoicePending:true },
    { id:"confirmed", amount:950.125 },
    { id:"waived", amount:0, invoicePending:false }
  ] }] };
  const migrateBills = () => { run(46, s); run(47, s); };
  migrateBills();
  assert.deepEqual(s.properties[0].purchaseBills.map(bill => [bill.id,bill.amount,bill.invoicePending]), [
    ["pending", null, true], ["estimate", 1200, true], ["confirmed", 950.13, undefined], ["waived", 0, undefined]
  ]);
  const once = JSON.parse(JSON.stringify(s));
  migrateBills();
  assert.deepEqual(s, once);
});

test("step 48: keeps valid cost record links and leaves older bills available for review", function(){
  const validCost = { type:"acquisition", id:"legal" };
  const validLoan = { type:"loan", id:"loan", includedAmount:300.15 };
  const property = { acquisitionCosts:[{ id:"legal", amount:1200 }], loans:[{ id:"loan", borrowingCosts:900 }],
    purchaseBills:[
      { id:"first", amount:1200, costRecord:validCost },
      { id:"loan-fee", amount:300, costRecord:{ ...validLoan, includedAmount:300.149 } },
      { id:"old", amount:950 },
      { id:"duplicate", amount:100, costRecord:validCost },
      { id:"missing", amount:100, costRecord:{...validCost, id:"deleted"} },
      { id:"invalid", amount:100, costRecord:{...validLoan, includedAmount:-50} }
    ] };
  const s = { properties:[property] };
  const migrateBills = () => { run(46,s); run(47,s); run(48,s); };
  migrateBills();
  assert.deepEqual(property.purchaseBills.map(bill => bill.costRecord), [validCost, validLoan, undefined, undefined, undefined, undefined]);
  assert.equal(property.acquisitionCosts[0].amount, 1200);
  assert.equal(property.loans[0].borrowingCosts, 900);
  const once = JSON.parse(JSON.stringify(s));
  migrateBills();
  assert.deepEqual(s, once);
});

test("step 49: preserves purchase invoice references through reload and backup restore", function(){
  const ref = { id:"invoice-a", name:"Example invoice.pdf", type:"application/pdf", size:500, added:"2026-11-12" };
  const s = { purchases:[{ costs:[{ id:"inspection", receipts:[ref, ref, null, {id:""}] }, { id:"transfer", receipts:{} }] }],
    properties:[{ purchaseBills:[{ id:"legal", what:"Conveyancing", amount:900, receipts:[ref] }],
      purchaseInvoices:[{ id:"inspection", what:"Inspection", amount:300, receipts:[ref] }, {id:"legal", amount:900}, {id:""}] }] };
  const migrate = () => { run(46,s); run(47,s); run(48,s); run(49,s); };
  migrate();
  assert.deepEqual(s.purchases[0].costs, [{ id:"inspection", receipts:[ref] }, {id:"transfer"}]);
  assert.deepEqual(s.properties[0].purchaseBills[0].receipts, [ref]);
  assert.deepEqual(s.properties[0].purchaseInvoices, [{ id:"inspection", what:"Inspection", amount:300, receipts:[ref] }]);
  const once = clone(s);
  migrate();
  assert.deepEqual(s, once);
});

test("step 50: keeps unfiled receipts once, and drops stale inbox entries already filed on another device", function(){
  const ref = { id:"unfiled", name:"Example.pdf", type:"application/pdf", size:500, added:"2026-11-12" };
  const filed = { ...ref, id:"filed" };
  const queued = { receipts:[ref], merchant:" Example shops ", date:"2026-02-30", amount:100.125 };
  const s = { transactions:[{ receipts:[filed] }], receiptInbox:[queued, queued, { receipts:[filed] }, null] };
  run(50,s);
  assert.deepEqual(s.receiptInbox, [{ id:ref.id, name:ref.name, receipts:[ref], merchant:"Example shops", date:"", amount:100.13 }]);
  const once = clone(s);
  run(50,s);
  assert.deepEqual(s, once);
  const older = {};
  run(50,older);
  assert.deepEqual(older.receiptInbox, []);
});

test("step 51: keeps Buying match details only for an attached invoice", function(){
  const evidence = { receiptId:"sample-invoice", supplier:"  Example Legal  ", date:"2026-11-01", extra:"unused" };
  const s = { purchases:[{ costs:[
    { id:"legal", receipts:[{id:"sample-invoice"}], invoiceMatch:evidence },
    { id:"removed", receipts:[{id:"replacement"}], invoiceMatch:evidence },
    { id:"older" },
    { id:"bad-date", receipts:[{id:"sample-invoice"}], invoiceMatch:{...evidence, date:"2026-02-31"} }
  ] }] };
  run(51,s);
  assert.deepEqual(s.purchases[0].costs.map(c=>c.invoiceMatch),[
    { receiptId:"sample-invoice", supplier:"Example Legal", date:"2026-11-01" },
    undefined,undefined,{ receiptId:"sample-invoice", supplier:"Example Legal", date:"" }
  ]);
  const once = clone(s);
  run(51,s);
  assert.deepEqual(s,once);
});

test("step 52: keep valid Buying due dates and remove malformed ones", function(){
  const costs = [
    { dueDate:"2028-02-29" }, { dueDate:"2026-02-29" }, { dueDate:"29/02/2028" }, { dueDate:"" }, {}
  ];
  const s = { purchases:[{ costs }, {}] };
  step(52).run(s);
  assert.deepEqual(costs, [{dueDate:"2028-02-29"},{},{},{},{}]);
  step(52).run(s);
  assert.deepEqual(costs, [{dueDate:"2028-02-29"},{},{},{},{}]);
});

test("step 53: validate instalment schedules and their transaction links", function(){
  const row = {id:"first",dueDate:"2026-12-04",amount:600};
  const s = { purchases:[{costs:[{instalments:[row,{...row,amount:700},{id:"other",dueDate:"invalid",amount:400}]}]}],
    properties:[{purchaseBills:[{instalments:[]},{instalments:[row]}]}],
    transactions:[{forProperty:"home",forCost:"legal",forInstalment:"first"},{forInstalment:"first"}] };
  step(53).run(s);
  assert.deepEqual(s.purchases[0].costs[0].instalments,[row]);
  assert.deepEqual(s.properties[0].purchaseBills,[{},{instalments:[row]}]);
  assert.deepEqual(s.transactions,[{forProperty:"home",forCost:"legal",forInstalment:"first"},{}]);
  assert.deepEqual(run(53,clone(s)),s);
});

test("step 54: validate split descriptions without rewriting older allocations", function(){
  const rows = [{splitGroup:"old",what:"Example food",amount:75},{splitGroup:"old",what:"Example toys",amount:25},
    {splitGroup:"new",splitWhat:"Example Pets"},{splitGroup:"invalid",splitWhat:42},{splitWhat:"Unsplit"}];
  step(54).run({transactions:rows});
  assert.deepEqual(rows,[{splitGroup:"old",what:"Example food",amount:75},{splitGroup:"old",what:"Example toys",amount:25},
    {splitGroup:"new",splitWhat:"Example Pets"},{splitGroup:"invalid"},{}]);
});

test("step 55: keep dated budget replacements and retire self-links", function(){
  const shared = [{id:"legacy",endDate:"2026-10-31"}, {id:"old",endDate:"2026-10-31",budgetReplacement:"merged"},
    {id:"self",endDate:"2026-10-31",budgetReplacement:"self"}, {id:"active",budgetReplacement:"merged"},
    {id:"invalid",endDate:"2026-10-31",budgetReplacement:1}];
  step(55).run({shared});
  assert.deepEqual(shared.map(l=>l.budgetReplacement),[undefined,"merged","",undefined,undefined]);
});

test("step 56: bill reminder dismissals keep only the saved occurrence flags", () => {
  assert.deepEqual(migrateState({}).dismissedBillOccurrences, {});
  const saved = migrateState({ dismissedBillOccurrences: { "sample:2026-11-02": true, "sample:2026-12-02": false, bad: true } });
  assert.deepEqual(saved.dismissedBillOccurrences, { "sample:2026-11-02": true });
});

test("step 57: preserves an explicit child count and defaults older households to none", () => {
  assert.equal(migrateState({}).tax.medicareDependentChildren, 0);
  assert.equal(migrateState({ tax: { medicareDependentChildren: "2" } }).tax.medicareDependentChildren, 2);
  for(const invalid of [-1, 1.5, "unknown"]){
    assert.equal(migrateState({ tax: { medicareDependentChildren: invalid } }).tax.medicareDependentChildren, 0);
  }
});

test("step 58: supplies planning defaults and preserves saved decisions", () => {
  const older = {};
  step(58).run(older);
  assert.deepEqual(older.offsetPlanning, { accounts: {}, loans: {}, decisions: {} });
  older.offsetPlanning.decisions["bill:example"] = { status: "dismissed" };
  step(58).run(older);
  assert.equal(older.offsetPlanning.decisions["bill:example"].status, "dismissed");
});

test("step 59: keeps valid saved cash what-ifs and drops invalid or duplicate rows", () => {
  const household = {};
  step(59).run(household);
  assert.deepEqual(household.cashWhatIfs, []);
  const record = { id: "cash-test", name: "Household contingency", rateRise: 1, incomeChange: -200,
    incomeStart: 1, expense: 1000, expenseMonth: 4, monthlyImprovement: 50 };
  household.cashWhatIfs = [record, record, { ...record, id: "bad-month", expenseMonth: 12 }, null];
  step(59).run(household);
  step(59).run(household);
  assert.deepEqual(household.cashWhatIfs, [record]);
});

test("step 60: preserves valid contributions and leaves older goals usable", () => {
  const contribution = { amount: 200, source: "example-cash", savedOn: "2026-12-09" };
  const household = { savingsGoals: [{ id: "older" }, { contributionFollowup: contribution }, { contributionFollowup: { amount: -1 } }] };
  step(60).run(household);
  assert.deepEqual(household.savingsGoals, [{ id: "older" }, { contributionFollowup: contribution }, {}]);
});

test("step 61: saved usage preserves legacy amounts and discards invalid assumptions", () => {
  const valid = { kind:"visit", quantity:2, price:15, freq:"Weekly" };
  const shared = [{ expectedSpend:30 }, { freq:"Weekly", usageBasis:valid, usageOnce:{ ...valid, month:"2026-13" } }];
  step(61).run({ shared });
  assert.deepEqual(shared, [{ expectedSpend:30 }, { freq:"Weekly", usageBasis:valid }]);
});

test("step 62: keeps valid card statement evidence and the older manual total", () => {
  const evidence = { start:"2025-04-01", end:"2025-04-30", entries:[] };
  const row = { statements:{ Card:70 }, cardStatements:{
    good:evidence, bad:{ ...evidence, start:"2025-04-31" }, wrongMonth:{ ...evidence, end:"2025-05-01" }
  } };
  step(62).run({ monthReviews:{ "2025-04":row } });
  assert.deepEqual(row, { statements:{ Card:70 }, cardStatements:{ good:[evidence] } });
});

test("step 63: preserves a saved payday plan and defaults an older backup", () => {
  const plan = { payId:"pay-1", status:"saved", savedOn:"2025-04-02", next:"2025-04-16",
    kind:"cash", target:"", accountId:"bank", amount:0, bills:450 };
  const st = { paydayPlan:plan };
  step(63).run(st);
  assert.deepEqual(st.paydayPlan,plan);
  const older = {};
  step(63).run(older);
  assert.equal(older.paydayPlan,null);
});

test("step 64: keeps a well-formed repayment and ignores invalid repayment dates", () => {
  const good = { start:"2026-04-02", end:"2026-04-30", entries:null,
    repayment:{ due:"2026-05-09", amount:145, accountId:"cash" } };
  const bad = { start:"2026-03-02", end:"2026-04-01", entries:null,
    repayment:{ due:"2026-04-01", amount:145, accountId:"cash" } };
  const household = { monthReviews:{ "2026-04":{ cardStatements:{ card:[bad,good] } } } };
  const migrated = migrateState(household).monthReviews["2026-04"].cardStatements.card;
  assert.equal(migrated[0].repayment,undefined);
  assert.deepEqual(migrated[1].repayment,good.repayment);
});

test("step 65: keeps a saved shortfall reminder and defaults an older backup", () => {
  const plan = { status:"saved", targetId:"everyday", sourceId:"savings", amount:800, breach:"2026-06-12",due:"2026-06-11",savedOn:"2026-06-09" };
  assert.deepEqual(run(65,{shortfallPlan:plan}).shortfallPlan,plan);
  assert.equal(run(65,{shortfallPlan:{ ...plan, due:"2026-06-13" }}).shortfallPlan,null);
  assert.equal(run(65,{}).shortfallPlan,null);
});

test("step 66: keeps legacy bill matches and validates their optional settlement details", () => {
  const legacy = { lineId:"rates", due:"2026-12-20" };
  const settled = { ...legacy, expected:480, settled:true };
  const saved = [{ billOccurrence:legacy }, { billOccurrence:settled }, { billOccurrence:{ ...legacy, expected:-1, settled:"yes" } }, {}];
  step(66).run({ transactions:saved });
  assert.deepEqual(saved, [{ billOccurrence:legacy }, { billOccurrence:settled }, { billOccurrence:legacy }, {}]);
});

test("step 67: older backups have no habits and saved choices survive", () => {
  const rule = { status:"active", label:"Market run", amount:72, skipped:"2026-06-06" };
  assert.deepEqual(run(67,{}).spendingHabits,{});
  assert.deepEqual(run(67,{ spendingHabits:{ groceries:rule, "merchant:empty":{ amount:-1 }, unexpected:{ status:"active" } } }).spendingHabits,
    { groceries:rule });
});

test("step 68: older households start without money decisions and valid choices survive", () => {
  const saved = { id:"example-decision", mode:"cash", choice:"reserve", savedOn:"2026-12-12", reviewOn:"2027-01-12",
    draft:{ priority:"access", years:1, sourceId:"example-bank", amount:1500 },
    snapshot:{ cash:7500, ready:true, amount:1500 } };
  assert.deepEqual(run(68,{}).moneyDecisions,[]);
  assert.deepEqual(run(68,{ moneyDecisions:[null,{...saved, reviewOn:"2026-12-01"}, saved, saved] }).moneyDecisions,[saved]);
});

test("step 69: keep only household review totals and recognised preferences",()=>{
  assert.deepEqual(run(69,{}).reviewPreferences,{});
  const baseline={date:"2026-12-01",net:100,loans:80,bills:30,committed:20};
  assert.deepEqual(run(69,{reviewPreferences:{region:"NSW",priority:"bogus",baseline:{...baseline,note:"omit"}}}).reviewPreferences,{region:"NSW",baseline});
  assert.deepEqual(run(69,{reviewPreferences:{baseline:{...baseline,net:null}}}).reviewPreferences,{});
});
