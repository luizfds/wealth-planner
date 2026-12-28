import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../src/state.js";
import { searchApp, resolveSearchResult } from "../src/lib/search.js";

function withState(overrides, fn){
  var saved = {};
  Object.keys(overrides).forEach(function(key){ saved[key] = state[key]; state[key] = overrides[key]; });
  try{ fn(); } finally { Object.keys(overrides).forEach(function(key){ state[key] = saved[key]; }); }
}

test("searchApp returns nothing for an empty or blank query", function(){
  withState({ shared: [{ id: "s1", what: "Netflix", amount: 20, freq: "Monthly" }] }, function(){
    assert.deepEqual(searchApp(""), []);
    assert.deepEqual(searchApp("   "), []);
  });
});

test("searchApp matches case-insensitively and by substring, across record types", function(){
  withState({
    shared: [{ id: "s1", what: "Netflix Subscription", amount: 20, freq: "Monthly" }],
    transactions: [{ id: "t1", what: "Netflix charge", amount: 19.99, date: "2026-01-01" }],
    assets: [{ what: "Vanguard ETF", category: "Shares", amount: 5000 }]
  }, function(){
    var results = searchApp("netflix");
    assert.equal(results.length, 2);
    var types = results.map(function(r){ return r.type; }).sort();
    assert.deepEqual(types, ["Expense", "Transaction"]);
    assert.equal(searchApp("vanguard").length, 1);
    assert.equal(searchApp("VANGUARD").length, 1);
    assert.equal(searchApp("doesnotexist").length, 0);
  });
});

test("searchApp points a property result at its own card via scrollToId", function(){
  withState({ properties: [{ id: "p1", what: "45 Example St", kind: "IP", value: 800000 }] }, function(){
    var results = searchApp("example");
    assert.equal(results.length, 1);
    assert.equal(results[0].type, "Property");
    assert.equal(results[0].page, "properties");
    assert.equal(results[0].extra.scrollToId, "property-card-p1");
  });
});

test("searchApp points an asset result at its own category subpage", function(){
  withState({ assets: [{ what: "CBA Savings", category: "Cash", amount: 10000 }] }, function(){
    var results = searchApp("cba");
    assert.equal(results.length, 1);
    assert.equal(results[0].page, "assets");
    assert.equal(results[0].extra.sub, "Cash");
  });
});

test("searchApp covers income, debts and accounts too", function(){
  withState({
    income: [{ what: "Sam's Salary", person: "Sam", amount: 5000, freq: "Monthly" }],
    debts: [{ what: "Credit Card Debt", balance: 2000 }],
    accounts: [{ name: "Everyday Account", type: "debit" }]
  }, function(){
    assert.equal(searchApp("salary")[0].page, "income");
    var debtResult = searchApp("credit card debt")[0];
    // #413: debts are edited on Accounts (Investments → Summary went).
    assert.equal(debtResult.page, "accounts");
    assert.equal(debtResult.extra.sub, undefined);
    assert.equal(searchApp("everyday")[0].page, "accounts");
  });
});

test("searchApp finds a description-less transaction by its linked budget line's name", function(){
  withState({
    shared: [{ id: "s1", what: "Groceries", amount: 200, freq: "Monthly" }],
    transactions: [{ id: "t1", date: "2026-03-04", amount: 87.4, what: "", linkedExpenseId: "s1" }]
  }, function(){
    var hit = searchApp("grocer").find(function(r){ return r.type === "Transaction"; });
    assert.ok(hit, "a transaction with no description of its own should still match its budget line's name");
    assert.equal(hit.label, "Groceries");
  });
});

// ---------------- A result has to be a destination, not just a page ----------------
// "expenses" alone stopped being an answer once that page grew two subtabs and its budget groups
// started collapsed: landing there without saying which subtab, and without opening the card the
// row sits in, leaves the thing you searched for off-screen with nothing saying where it went.

test("an Expense result names the Budget subtab and the line to reveal", function(){
  withState({
    shared: [{ id: "s1", what: "Groceries", amount: 430, freq: "Weekly" }],
    home: {}, properties: [], transactions: [], income: [], assets: [], debts: [], accounts: []
  }, function(){
    var hit = searchApp("groceries").find(function(r){ return r.type === "Expense"; });
    assert.ok(hit, "the budget line is found");
    assert.equal(hit.page, "expenses");
    assert.equal(hit.extra.sub, "budget");
    assert.equal(hit.extra.lineId, "s1", "without the id there is no way to open the card it's in");
  });
});

test("a Transaction result names the Spending subtab, which is where transactions are listed", function(){
  withState({
    shared: [{ id: "s1", what: "Groceries", amount: 430, freq: "Weekly" }],
    home: {}, properties: [], income: [], assets: [], debts: [], accounts: [],
    transactions: [{ id: "t1", date: "2026-08-31", amount: 119, what: "", linkedExpenseId: "s1" }]
  }, function(){
    var hit = searchApp("groceries").find(function(r){ return r.type === "Transaction"; });
    assert.ok(hit, "the transaction is found by its linked line's name");
    assert.equal(hit.extra.sub, "spending", "Budget doesn't list transactions at all");
  });
});

test("an Asset result still routes by category — the shared `sub` key means two things", function(){
  // `sub` is an Assets category on that page and an Expenses subtab on this one. A regression here
  // would send someone searching for super to a subtab that doesn't exist.
  withState({
    shared: [], home: {}, properties: [], transactions: [], income: [], debts: [], accounts: [],
    assets: [{ what: "Sam's Super", category: "Super", amount: 63000 }]
  }, function(){
    var hit = searchApp("super").find(function(r){ return r.type === "Asset"; });
    assert.equal(hit.page, "assets");
    assert.equal(hit.extra.sub, "Super");
  });
});


test("stable search identities survive reorder and rename, and fail on deletion", function(){
  withState({ transactions: [{ id: "first", what: "Example charge", date: "2025-01-01", amount: 100 },
    { id: "second", what: "Example charge", date: "2026-01-01", amount: 200 }] }, function(){
    var result = searchApp("Example charge")[1];
    assert.deepEqual(result.extra.detail, { kind: "transaction", id: "second" });
    state.transactions.reverse();
    state.transactions[0].what = "Renamed charge";
    assert.equal(resolveSearchResult(result.key).label, "Renamed charge");
    state.transactions.shift();
    assert.equal(resolveSearchResult(result.key), null);
    assert.equal(resolveSearchResult(null), null);
  });
});

test("context distinguishes duplicate income names and inherited transaction accounts", function(){
  withState({ income: [{ id: "alex-pay", what: "Salary", person: "Alex", amount: 5000, freq: "Monthly" },
    { id: "sam-pay", what: "Salary", person: "Sam", amount: 6000, freq: "Monthly" }],
    shared: [{ id: "line-example", what: "Example bill", account: "Bank One" }],
    transactions: [{ id: "charge-example", what: "Example payment", linkedExpenseId: "line-example", date: "2025-01-01", amount: 100 }] }, function(){
    assert.deepEqual(searchApp("Sam").find(function(r){ return r.type === "Income"; }).extra.detail, { kind: "income", id: "sam-pay" });
    var transaction = searchApp("Bank One").find(function(r){ return r.type === "Transaction"; });
    assert.match(transaction.sublabel, /2025/);
    assert.match(transaction.sublabel, /Bank One/);
    assert.equal(resolveSearchResult(searchApp("Calculators")[0].key).page, "calc");
  });
});


test("computed income retains its source identity when regenerated", function(){
  withState({ income: [{ syntheticNetFor: "Alex", computed: true, what: "Alex take-home", amount: 5000, freq: "Monthly" }] }, function(){
    var hit = searchApp("Alex take-home")[0];
    assert.ok(hit.key);
    state.income = [{ syntheticNetFor: "Alex", computed: true, what: "Updated take-home", amount: 6000, freq: "Monthly" }];
    assert.equal(resolveSearchResult(hit.key).label, "Updated take-home");
  });
});

test("attachments match filenames and related records without opening the files", function(){
  const ref = (id, name) => ({ id, name });
  withState({
    purchases: [{ id:"buying-home", what:"8 Example Road", costs:[{ id:"survey", what:"Building survey", receipts:[ref("survey-pdf", "report.pdf")] }] }],
    properties: [{ id:"owned-home", what:"4 Sample Lane", purchaseBills:[{ id:"bill", what:"Conveyancing", receipts:[ref("legal-pdf", "invoice-076.pdf")] }],
      purchaseInvoices:[{ id:"historic", what:"Inspection", receipts:[ref("archive-pdf", "condition.pdf")] }] }],
    transactions: [{ id:"payment", what:"Elm Legal", date:"2026-11-30", forProperty:"owned-home", forCost:"bill", receipts:[ref("proof", "payment.jpg")] }],
    shared: [{ id:"internet", what:"Home internet", receipts:[ref("internet-pdf", "monthly-charge.pdf")] }],
    home: { Move:[{ id:"moving", what:"Moving quote", receipts:[ref("quote", "removals.pdf")] }] },
    taxYears: { 2025:{ people:{ Alex:{ deductions:[{ what:"Equipment", receipts:[ref("equipment", "purchase.png")] }] } },
      evidenceReceipts:{ "prop:owned-home:agent":[ref("summary", "annual.pdf")] } } }
  }, function(){
    const attachment = query => searchApp(query).find(r => r.extra.attachment);
    assert.equal(attachment("SURVEY Example Road").label, "report.pdf");
    assert.deepEqual(attachment("sample conveyancing invoice").extra.attachment.source, { kind:"property-bill", propertyId:"owned-home", rowId:"bill" });
    assert.equal(attachment("sample elm legal").extra.detail.id, "payment");
    assert.equal(attachment("inspection sample").extra.attachment.source.kind, "property-invoice");
    assert.equal(attachment("home internet receipt").extra.detail.id, "internet");
    assert.equal(attachment("move removals").label, "removals.pdf");
    assert.equal(attachment("FY25/26 Alex equipment").extra.attachment.source.ownerKey, "ded:2025:Alex:0");
    assert.equal(attachment("sample agent annual").extra.attachment.source.ownerKey, "ev:2025:prop:owned-home:agent");
    const key = attachment("invoice-076.pdf").key;
    state.properties[0].purchaseBills[0].receipts = [];
    assert.equal(resolveSearchResult(key), null);
  });
});

test("search identifies cents, bank text and event items across words",()=>{
  withState({projects:[{id:"abc",name:"Moving house",items:[{id:"chair",store:"Office Co",name:"Swivel chair"}]}],
    transactions:[{id:"tx",project:"abc",eventItemId:"chair",amount:1260.44,date:"2026-11-01",what:"Desk",bankWhat:"OFFICE CO CITY"}]},()=>{
    assert.equal(searchApp("1260.44 city chair")[0].extra.detail.id,"tx");
    const result=searchApp("chair moving").find(r=>r.type==="Planned item");
    assert.equal(resolveSearchResult(result.key).extra.itemId,"chair");
  });
});
