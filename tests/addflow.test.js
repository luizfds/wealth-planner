// Adding one question at a time (November 2026): the order of the questions, the line under a figure, and the record
// the answers make. calc/addflow.js — no DOM.
import { test } from "node:test";
import assert from "node:assert/strict";
import { state } from "../src/state.js";
import { flowSteps, stepNeeds, stepSkippable, liveLine, repaymentEstimate, suggestedLoan, propertyFromAnswers,
  addPropertyFromAnswers, addPurchaseFromAnswers, addAccountFromAnswers, addPersonFromAnswers, expenseFieldsFromAnswers, addHoldingFromAnswers, incomeFieldsFromAnswers, loanFieldsFromAnswers, costFieldsFromAnswers } from "../src/calc/addflow.js";
import { computePersonTax, scenarioIncomeMonthly } from "../src/calc/tax.js";
import { loanBalance, loanInterestMonthly, loanBalanceAfterMonths, ipExpensesMonthly } from "../src/calc/property.js";
import { sumField } from "../src/calc/ledger.js";

var n = 0;
var genId = function(p){ return p + "-" + (++n); };
var fmt = function(x){ return "$" + Math.round(x).toLocaleString("en-AU"); };

test("a property's questions: the loan's three only when there is one; buying its own", function(){
  assert.deepEqual(flowSteps("property", {}), ["kind", "name", "bought", "value", "hasLoan", "check"]);
  assert.deepEqual(flowSteps("property", { kind: "PPOR", hasLoan: true }),
    ["kind", "name", "bought", "value", "hasLoan", "loanBalance", "loanRate", "loanRepay", "check"]);
  assert.deepEqual(flowSteps("property", { kind: "IP", hasLoan: false }), ["kind", "name", "bought", "value", "hasLoan", "check"]);
  assert.deepEqual(flowSteps("property", { kind: "buying" }), ["kind", "name", "use", "priceDeposit", "settlement", "buyLoan", "check"]);
});

test("an account's questions: an offset asks which loan", function(){
  assert.deepEqual(flowSteps("account", { kind: "savings" }), ["kind", "name", "balance"]);
  assert.deepEqual(flowSteps("account", { kind: "offset" }), ["kind", "name", "loan", "balance"]);
});

test("only a kind and a name have to be answered (and an offset's loan, and yes or no to a loan)", function(){
  assert.match(stepNeeds("property", "kind", {}), /Choose/);
  assert.equal(stepNeeds("property", "kind", { kind: "IP" }), "");
  assert.match(stepNeeds("property", "name", { name: "  " }), /name/);
  assert.equal(stepNeeds("property", "name", { name: "1 Example St" }), "");
  assert.match(stepNeeds("account", "loan", {}), /loan/);
  assert.match(stepNeeds("property", "hasLoan", {}), /Yes or No/);
  assert.equal(stepNeeds("property", "hasLoan", { hasLoan: false }), "");
  assert.equal(stepNeeds("property", "value", {}), "");
  assert.ok(stepSkippable("bought") && stepSkippable("value") && !stepSkippable("name") && !stepSkippable("kind"));
});

test("the line under a figure says what it means", function(){
  assert.equal(liveLine("value", { price: "500,000", value: "600000" }, fmt), "Worth $100,000 more than you paid — 20%.");
  assert.equal(liveLine("value", { price: 500000, value: 450000 }, fmt), "Worth $50,000 less than you paid — 10%.");
  assert.equal(liveLine("value", { value: 450000 }, fmt), "", "nothing paid, nothing to compare");
  assert.equal(liveLine("loanBalance", { balance: "$300,000", value: 500000 }, fmt), "60% of what it's worth.");
  assert.equal(liveLine("priceDeposit", { price: 640000, deposit: 64000 }, fmt), "10% down — a loan of about $576,000.");
  assert.equal(liveLine("buyLoan", { price: 640000, loanAmount: 576000 }, fmt), "90% of the price.");
  assert.match(liveLine("loanRepay", { balance: 300000, rate: 6, termYears: 30 }, fmt), /^About \$1,799 a month\.$/);
  assert.match(liveLine("loanRepay", { balance: 300000, rate: 6, repaymentType: "IO" }, fmt), /^About \$1,500 a month, all interest\.$/);
  assert.equal(repaymentEstimate({ balance: 300000 }), 0, "no rate, no estimate");
  assert.equal(suggestedLoan({ price: 640000, deposit: 64000 }), 576000);
});

test("a home owned, with its loan", function(){
  var p = propertyFromAnswers({ kind: "PPOR", name: " 1 Example St ", price: "720,000", bought: "2021-03-15", value: "850,000",
    hasLoan: true, balance: "512,000", rate: "6.04", repaymentType: "PI", termYears: "26", freq: "Fortnightly" }, genId);
  assert.equal(p.what, "1 Example St");
  assert.equal(p.kind, "PPOR");
  assert.deepEqual([p.value, p.purchasePrice, p.purchaseDate], [850000, 720000, "2021-03-15"]);
  assert.equal(p.loans.length, 1);
  var l = p.loans[0];
  assert.deepEqual([l.balance, l.rate, l.termYears, l.repaymentType, l.repaymentMode, l.manualRepaymentFreq, l.what], [512000, 6.04, 26, "PI", "auto", "Fortnightly", "Home loan"]);
  assert.deepEqual(p.pmFee, { percent: 0, flat: 0 });
});

test("an investment with no loan, its value left for later: what was paid", function(){
  var p = propertyFromAnswers({ kind: "IP", name: "2 Sample Rd", price: 400000, hasLoan: false }, genId);
  assert.equal(p.kind, "IP");
  assert.equal(p.value, 400000);
  assert.deepEqual(p.loans, []);
  assert.deepEqual(p.pmFee, { percent: 6, flat: 5.5 });
  var st = { properties: [] };
  assert.equal(addPropertyFromAnswers(st, { kind: "PPOR", name: "Home" }, genId), st.properties[0]);
  assert.equal(st.properties[0].purchasePrice, null);
});

test("a home being bought: a purchase, its loan the price less the deposit unless one's given, a plan underneath", function(){
  var st = { purchases: [], assets: [], purchase: { "Buy a house": { enabled: true, price: 500000, depositPct: 20, rate: 6, state: "VIC", otherCosts: [] } } };
  var p = addPurchaseFromAnswers(st, { kind: "buying", name: "3 Example Ave", use: "IP", price: "640,000", deposit: "64,000", settlementDate: "2027-02-12", rate: "5.89" }, genId);
  assert.deepEqual([p.what, p.kind, p.price, p.deposit, p.loanAmount, p.rate, p.settlementDate], ["3 Example Ave", "IP", 640000, 64000, 576000, 5.89, "2027-02-12"]);
  assert.ok(p.costs.length > 0, "the usual costs to start its list");
  assert.equal(st.assets.length, 1, "its deposit held");
  var q = addPurchaseFromAnswers(st, { kind: "buying", name: "Plan home", plan: "Buy a house", loanAmount: "390,000" }, genId);
  assert.deepEqual([q.price, q.deposit, q.loanAmount, q.rate, q.stateCode], [500000, 100000, 390000, 6, "VIC"]);
});

test("an account: its balance where it's kept — a savings account's Cash asset, a card's debt, an offset on its loan", function(){
  var keep = { accounts: state.accounts, assets: state.assets, debts: state.debts, properties: state.properties };
  try {
    state.accounts = []; state.assets = []; state.debts = [];
    state.properties = [{ id: "p1", what: "Home", loans: [{ id: "l1", balance: 400000, offsetBalance: 0 }] }];
    var s = addAccountFromAnswers(state, { kind: "savings", name: "Bank One Saver", balance: "12,500" }, genId, "2026-11-20");
    assert.equal(s.type, "savings");
    assert.match(s.link, /^asset:/);
    assert.equal(state.assets[0].amount, 12500);
    var c = addAccountFromAnswers(state, { kind: "credit", name: "Card", balance: "1,200.50" }, genId, "2026-11-20");
    assert.match(c.link, /^debt:/);
    assert.equal(state.debts[0].balance, 1200.5);
    var o = addAccountFromAnswers(state, { kind: "offset", name: "Offset", loanId: "l1", balance: "30000" }, genId, "2026-11-20");
    assert.equal(o.link, "offset:l1");
    assert.equal(state.properties[0].loans[0].offsetBalance, 30000);
    var e = addAccountFromAnswers(state, { kind: "everyday", name: "Bank One Everyday" }, genId, "2026-11-20");
    assert.equal(e.link, "", "no balance given, nothing made for it");
  } finally { Object.assign(state, keep); }
});

test("a person, a budget line, a holding: their questions, what each needs, and what each makes", function(){
  assert.deepEqual(flowSteps("person", {}), ["name", "pay", "dob"]);
  assert.deepEqual(flowSteps("expense", {}), ["name", "amountFreq", "account"]);
  assert.deepEqual(flowSteps("holding", {}), ["symbol", "units", "cost"]);
  assert.match(stepNeeds("person", "name", { name: "Alex", taken: ["Alex"] }), /already someone/);
  assert.equal(stepNeeds("person", "name", { name: "Sam", taken: ["Alex"] }), "");
  assert.match(stepNeeds("holding", "symbol", { symbol: "not a code!" }), /code/);
  assert.equal(stepNeeds("holding", "symbol", { symbol: "vas" }), "");
  assert.match(stepNeeds("holding", "units", { units: "0" }), /more than none/);
  assert.ok(stepSkippable("dob") && stepSkippable("pay") && stepSkippable("account") && stepSkippable("cost"));
  const st = { income: [], tax: { settings: { Alex: { phi: true } } }, assets: [] };
  const row = addPersonFromAnswers(st, { name: " Sam ", amount: "90,000", freq: "Yearly", dob: "1990-04-01" }, genId);
  assert.deepEqual([row.what, row.person, row.incomeType, row.amount, row.freq], ["Sam's pay", "Sam", "Gross", 90000, "Yearly"]);
  assert.equal(st.tax.settings.Sam.dateOfBirth, "1990-04-01");
  assert.deepEqual(st.tax.settings.Alex, { phi: true }, "another person's settings untouched");
  assert.deepEqual(expenseFieldsFromAnswers({ name: " Electricity ", amount: "1,250.50", freq: "Quarterly", account: "Bank One" }), { what: "Electricity", amount: 1250.5, freq: "Quarterly", account: "Bank One" });
  const h = addHoldingFromAnswers(st, { symbol: " vas ", units: "1,200", cost: "88.50", person: "Sam" });
  assert.deepEqual([h.what, h.symbol, h.category, h.quantity, h.avgCost, h.person, h.market], ["VAS", "VAS", "Shares", 1200, 88.5, "Sam", "ASX"]);
  assert.equal(addHoldingFromAnswers(st, { symbol: "IOZ", units: "10" }).avgCost, null, "skipped: not $0");
});

test("an income line's questions: pay asks about super and sacrifice, anything else doesn't", function(){
  assert.deepEqual(flowSteps("income", {}), ["person", "type", "name", "amountFreq", "account", "check"]);
  assert.deepEqual(flowSteps("income", { incomeType: "Net" }), ["person", "type", "name", "amountFreq", "account", "check"]);
  assert.deepEqual(flowSteps("income", { incomeType: "Gross" }),
    ["person", "type", "name", "amountFreq", "super", "sacrifice", "account", "check"]);
  assert.deepEqual(flowSteps("income", { incomeType: "Gross", sacrificeMode: "percent" }),
    ["person", "type", "name", "amountFreq", "super", "sacrifice", "sacrificeValue", "account", "check"]);
  assert.deepEqual(flowSteps("income", { incomeType: "Gross", sacrificeMode: "amount" }),
    ["person", "type", "name", "amountFreq", "super", "sacrifice", "sacrificeValue", "account", "check"]);
  assert.match(stepNeeds("income", "person", {}), /Choose/);
  assert.equal(stepNeeds("income", "person", { person: "Sam" }), "");
  assert.equal(stepNeeds("income", "person", { person: "" }), "", "the household is a choice, not an omission");
  assert.match(stepNeeds("income", "type", {}), /Choose/);
  assert.equal(stepNeeds("income", "type", { incomeType: "Net" }), "");
  assert.equal(stepNeeds("income", "type", { incomeType: "Gross", person: "Sam" }), "");
  assert.match(stepNeeds("income", "type", { incomeType: "Gross", person: "" }), /belongs to a person/);
  assert.match(stepNeeds("income", "name", { name: "  " }), /name/);
  assert.equal(stepNeeds("income", "name", { name: "Rent" }), "");
  assert.match(stepNeeds("income", "sacrificeValue", { sacrificeMode: "percent", sacrificeValue: "0" }), /more than none/);
  assert.match(stepNeeds("income", "sacrificeValue", { sacrificeMode: "percent", sacrificeValue: "150" }), /100/);
  assert.equal(stepNeeds("income", "sacrificeValue", { sacrificeMode: "percent", sacrificeValue: "10" }), "");
  assert.equal(stepNeeds("income", "sacrificeValue", { sacrificeMode: "amount", sacrificeValue: "500" }), "");
  assert.ok(stepSkippable("account") && !stepSkippable("person") && !stepSkippable("type") && !stepSkippable("name") && !stepSkippable("super") && !stepSkippable("sacrifice"));
  assert.equal(liveLine("amountFreq", { amount: "120,000", freq: "Yearly" }, fmt), "That's about $10,000 a month.");
  assert.equal(liveLine("amountFreq", { amount: 2000, freq: "Monthly" }, fmt), "");
});

test("an income line: what the answers make, and what they default to", function(){
  assert.deepEqual(incomeFieldsFromAnswers({ person: "Sam", incomeType: "Gross", name: "Sam's pay", amount: "120,000", freq: "Yearly",
    superMode: "Included", sacrificeMode: "percent", sacrificeValue: "10", account: "Bank One" }),
    { what: "Sam's pay", person: "Sam", incomeType: "Gross", amount: 120000, freq: "Yearly", superMode: "Included", sacrificeMode: "percent", sacrificeValue: 10, account: "Bank One" });
  assert.deepEqual(incomeFieldsFromAnswers({ person: "Sam", incomeType: "Gross", name: "Sam's pay", amount: "90,000" }),
    { what: "Sam's pay", person: "Sam", incomeType: "Gross", amount: 90000, freq: "Yearly", superMode: "On top", sacrificeMode: "none", sacrificeValue: 0, account: "" });
  assert.deepEqual(incomeFieldsFromAnswers({ person: "", incomeType: "Net", name: "Rent", amount: "2,000", freq: "Monthly" }),
    { what: "Rent", person: "", incomeType: "Net", amount: 2000, freq: "Monthly", superMode: "N/A", sacrificeMode: "none", sacrificeValue: 0, account: "" });
  // Pay with nobody on it is dead money — the tax chain only ever taxes a person's pay — so the
  // wizard makes it Net rather than a Gross row nobody's tax ever sees.
  assert.deepEqual(incomeFieldsFromAnswers({ person: "", incomeType: "Gross", name: "Pay", amount: "50,000", superMode: "On top", sacrificeMode: "percent", sacrificeValue: "5" }),
    { what: "Pay", person: "", incomeType: "Net", amount: 50000, freq: "Monthly", superMode: "N/A", sacrificeMode: "none", sacrificeValue: 0, account: "" });
});

test("an income line from the wizard is taxed and counted like one from the plain form", function(){
  var wizard = incomeFieldsFromAnswers({ person: "Sam", incomeType: "Gross", name: "Sam's pay", amount: "120,000", freq: "Yearly",
    superMode: "On top", sacrificeMode: "none", account: "" });
  var plain = { what: "Sam's pay", person: "Sam", incomeType: "Gross", amount: 120000, freq: "Yearly",
    superMode: "On top", sacrificeMode: "none", sacrificeValue: 0, account: "" };
  // The wizard's row is the plain form's row, field for field (an id is the form's own, not the flow's).
  assert.deepEqual(wizard, plain);
  var savedIncome = state.income, savedTax = state.tax, savedProps = state.properties;
  try {
    state.tax = { sgRate: 12, settings: {} }; state.properties = [];
    state.income = [Object.assign({ id: "inc-1" }, wizard)];
    var wTax = computePersonTax("Sam"), wMonthly = scenarioIncomeMonthly({});
    state.income = [Object.assign({ id: "inc-1" }, plain)];
    var pTax = computePersonTax("Sam"), pMonthly = scenarioIncomeMonthly({});
    assert.deepEqual(wTax, pTax);
    assert.equal(wMonthly, pMonthly);
    assert.ok(wTax.netTakeHome > 0, "the wizard's pay row has a take-home");
    // And a household Net row: counted as it arrives, no tax person invented for it.
    var net = incomeFieldsFromAnswers({ person: "", incomeType: "Net", name: "Rent", amount: "2,000", freq: "Monthly" });
    state.income = [Object.assign({ id: "inc-2" }, net)];
    assert.equal(scenarioIncomeMonthly({}), 2000);
    assert.equal(computePersonTax("Sam").taxable, 0, "rent nobody owns is nobody's taxable income");
  } finally { state.income = savedIncome; state.tax = savedTax; state.properties = savedProps; }
});

test("a loan on its own: what it's called, how much is owing, the rate, how it's paid off", function(){
  assert.deepEqual(flowSteps("loan", {}), ["name", "loanBalance", "loanRate", "loanRepay", "check"]);
  assert.deepEqual(flowSteps("loan", { repaymentType: "IO" }), ["name", "loanBalance", "loanRate", "loanRepay", "check"],
    "the loan's questions don't change with the answers");
  assert.match(stepNeeds("loan", "name", { name: "  " }), /name/);
  assert.equal(stepNeeds("loan", "name", { name: "Home loan" }), "");
  assert.equal(stepNeeds("loan", "loanBalance", {}), "", "owing can wait, as on a property's loan");
  assert.equal(stepNeeds("loan", "loanRate", {}), "", "the rate can wait, as on a property's loan");
  assert.equal(stepNeeds("loan", "loanRepay", {}), "", "repayments can wait, as on a property's loan");
  assert.ok(!stepSkippable("name") && !stepSkippable("loanBalance") && !stepSkippable("loanRepay") && stepSkippable("loanRate"),
    "only the rate carries a Skip, as on a property's loan");
  assert.match(liveLine("loanRepay", { balance: 400000, rate: 6, termYears: 30 }, fmt), /^About \$2,398 a month\.$/);
  assert.match(liveLine("loanRepay", { balance: 400000, rate: 6, repaymentType: "IO" }, fmt), /^About \$2,000 a month, all interest\.$/);
});

test("a loan on its own: what the answers make, and what they default to", function(){
  assert.deepEqual(loanFieldsFromAnswers({ name: "Investment loan", balance: "400,000", rate: "6.04", termYears: "26",
    repaymentType: "PI", freq: "Fortnightly" }),
    { what: "Investment loan", balance: 400000, rate: 6.04, termYears: 26, repaymentType: "PI", repaymentMode: "auto",
      manualRepaymentAmount: 0, manualRepaymentFreq: "Fortnightly", offsetBalance: 0 });
  assert.deepEqual(loanFieldsFromAnswers({ name: "Home loan", balance: "512,000", rate: "6" }),
    { what: "Home loan", balance: 512000, rate: 6, termYears: 30, repaymentType: "PI", repaymentMode: "auto",
      manualRepaymentAmount: 0, manualRepaymentFreq: "Monthly", offsetBalance: 0 });
  assert.deepEqual(loanFieldsFromAnswers({ name: "Home loan", balance: "", rate: "" }),
    { what: "Home loan", balance: 0, rate: 0, termYears: 30, repaymentType: "PI", repaymentMode: "auto",
      manualRepaymentAmount: 0, manualRepaymentFreq: "Monthly", offsetBalance: 0 });
});

test("a loan from the wizard is the plain form's loan, down to its repayments", function(){
  var wizard = loanFieldsFromAnswers({ name: "Home loan", balance: "400,000", rate: "6", termYears: "30",
    repaymentType: "PI", freq: "Monthly" });
  // The plain form's new loan, with the same figures typed into it (its id is the form's own, not the flow's).
  var plain = { what: "Home loan", balance: 400000, rate: 6, termYears: 30, repaymentType: "PI", repaymentMode: "auto",
    manualRepaymentAmount: 0, manualRepaymentFreq: "Monthly", offsetBalance: 0 };
  assert.deepEqual(wizard, plain);
  assert.equal(loanBalance(wizard), loanBalance(plain));
  assert.equal(loanInterestMonthly(wizard), loanInterestMonthly(plain));
  assert.equal(loanBalanceAfterMonths(wizard.balance, wizard.rate, wizard.termYears, 12, wizard.repaymentType),
    loanBalanceAfterMonths(plain.balance, plain.rate, plain.termYears, 12, plain.repaymentType));
  assert.ok(Math.abs(loanBalanceAfterMonths(wizard.balance, wizard.rate, wizard.termYears, 12, wizard.repaymentType) - 395088) < 1,
    "a year of principal-and-interest has paid the balance down");
  // And the property flow's loan, answered the same way, is the same loan again.
  var viaProperty = propertyFromAnswers({ kind: "PPOR", name: "1 Example St", hasLoan: true, balance: "400,000",
    rate: "6", termYears: "30", repaymentType: "PI", freq: "Monthly" }, genId).loans[0];
  assert.deepEqual([viaProperty.what, viaProperty.balance, viaProperty.rate, viaProperty.termYears, viaProperty.repaymentType,
    viaProperty.repaymentMode, viaProperty.manualRepaymentAmount, viaProperty.manualRepaymentFreq, viaProperty.offsetBalance],
    [wizard.what, wizard.balance, wizard.rate, wizard.termYears, wizard.repaymentType,
      wizard.repaymentMode, wizard.manualRepaymentAmount, wizard.manualRepaymentFreq, wizard.offsetBalance]);
});

test("a property cost's questions: what it's for, how much and how often, the account", function(){
  assert.deepEqual(flowSteps("cost", {}), ["name", "amountFreq", "account", "check"]);
  assert.match(stepNeeds("cost", "name", { name: "  " }), /Name it/);
  assert.equal(stepNeeds("cost", "name", { name: "Council rates" }), "");
  assert.ok(stepSkippable("account") && !stepSkippable("name") && !stepSkippable("amountFreq"),
    "only the account carries a Skip, as on a budget line");
  assert.equal(liveLine("amountFreq", { amount: "2,400", freq: "Quarterly" }, fmt), "That's about $800 a month.");
  assert.equal(liveLine("amountFreq", { amount: 200, freq: "Monthly" }, fmt), "");
});

test("a property cost: what the answers make, and what they default to", function(){
  assert.deepEqual(costFieldsFromAnswers({ name: "Council rates", amount: "2,080", freq: "Quarterly", account: "Bank One" }),
    { what: "Council rates", amount: 2080, freq: "Quarterly", account: "Bank One" });
  assert.deepEqual(costFieldsFromAnswers({ name: "Maintenance", amount: "1,200" }),
    { what: "Maintenance", amount: 1200, freq: "Monthly", account: "" });
  assert.deepEqual(costFieldsFromAnswers({ name: "Water", amount: "", freq: "" }),
    { what: "Water", amount: 0, freq: "Monthly", account: "" });
});

test("a property cost from the wizard is the plain form's cost, down to the property's figures", function(){
  var wizard = costFieldsFromAnswers({ name: "Council rates", amount: "2,080", freq: "Quarterly", account: "Bank One" });
  // The plain form's new cost, with the same figures typed into it (its id is the form's own, not the flow's).
  // The generic defaults are rows.js addRow's: Needs, a blank category, no account, $0 monthly.
  var plain = { what: "Council rates", classification: "Needs", category: "", account: "Bank One", amount: 2080, freq: "Quarterly" };
  var generic = { what: "New item", classification: "Needs", category: "", account: "", amount: 0, freq: "Monthly" };
  assert.deepEqual(Object.assign({}, generic, wizard), plain);
  var savedProps = state.properties;
  try {
    state.properties = [{ id: "p1", kind: "IP", income: [], expenses: [Object.assign({ id: "pe-1" }, plain)] }];
    var pMonthly = ipExpensesMonthly(), pYearly = sumField(state.properties[0].expenses, "yearly");
    state.properties = [{ id: "p1", kind: "IP", income: [], expenses: [Object.assign({ id: "pe-1" }, generic, wizard)] }];
    var wMonthly = ipExpensesMonthly(), wYearly = sumField(state.properties[0].expenses, "yearly");
    assert.equal(wMonthly, pMonthly);
    assert.equal(wYearly, pYearly);
    assert.ok(Math.abs(wMonthly - 2080 / 3) < 0.01, "a quarterly cost counts monthly as a third of it: " + wMonthly);
  } finally { state.properties = savedProps; }
});

test("skip an empty account picker without skipping the review", () => {
  assert.deepEqual(flowSteps("expense", {}, false), ["name","amountFreq"]);
  assert.deepEqual(flowSteps("cost", {}, false), ["name","amountFreq","check"]);
  assert.deepEqual(flowSteps("income", {}, false), ["person","type","name","amountFreq","check"]);
});
