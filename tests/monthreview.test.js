import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { setAccountBalance } from "../src/calc/accounts.js";
import { state, setState, migrateState } from "../src/state.js";
import { demoHousehold, demoReceipts } from "../src/calc/demo.js";
import { incomeTargets } from "../src/calc/received.js";
import { recalcComputedItems } from "../src/calc/engine.js";
import { bankBalanceReview, recordBankStatement, setBankStatement, monthReview, reviewMonth, statementInMonth, setStatementAmount, markReviewed, shiftMonth } from "../src/calc/monthreview.js";
import { cardStatementSnapshot, setCardStatement } from "../src/calc/cardstatement.js";
import { budgetActualReport, reportCsvRows } from "../src/calc/reports.js";

// Monthly review (v3.54.0), invented household.
function withState(fn){
  var keys = ["income", "incomeLog", "transactions", "transfers", "accounts", "properties", "purchases", "projects", "eventSharing", "assets", "monthReviews", "taxYears", "tax"];
  var keep = {}; keys.forEach(function(k){ keep[k] = state[k]; });
  try {
    state.income = [{ syntheticNetFor: "Alex", computed: true, what: "Alex — net", incomeType: "Net", amount: 5000, freq: "Monthly" },
      { id: "t", what: "Tutoring", incomeType: "Net", amount: 300, freq: "Monthly" },
      { id: "p", what: "Pay", person: "Alex", incomeType: "Gross", amount: 1, freq: "Yearly" }];
    state.properties = []; state.assets = []; state.transfers = []; state.taxYears = {}; state.monthReviews = {};
    state.tax = Object.assign({}, state.tax, { settings: { Alex: { dateOfBirth: "1990-01-01" } } });
    state.accounts = [{ name: "Card One", type: "credit", statementStartDay: 15 }, { name: "Bank One", type: "debit" }];
    state.incomeLog = [{ id: "a", date: "2026-09-14", amount: 4950, target: "net:Alex" }];
    state.transactions = [
      { id: "1", date: "2026-08-20", amount: 120, linkedExpenseId: "g", account: "Card One" },
      { id: "2", date: "2026-09-05", amount: 300, linkedExpenseId: "g", account: "Card One" },
      { id: "3", date: "2026-09-16", amount: 40, linkedExpenseId: "f", account: "Card One" }
    ];
    fn([{ id: "g", what: "Groceries", amount: 400, freq: "Monthly", category: "Groceries", account: "Card One" },
        { id: "f", what: "Fuel", amount: 100, freq: "Monthly", category: "Car", account: "Card One" },
        { id: "trip", what: "Travel", amount: 6000, freq: "Yearly", irregular: true, category: "Travel", account: "Bank One" }]);
  } finally { keys.forEach(function(k){ state[k] = keep[k]; }); }
}
var cat = function(items){ return function(t){ var i = items.find(function(x){ return x.id === t.linkedExpenseId; }); return i ? i.category : ""; }; };

test("money in, statements, and the month against the plan", function(){
  withState(function(items){
    var r = monthReview("2026-09", { items: items, categoryOf: cat(items), today: "2026-10-03" });
    assert.equal(r.label, "September 2026");
    assert.deepEqual(r.income.map(function(x){ return [x.key, x.received, x.planned]; }), [["net:Alex", 4950, 5000], ["income:t", 0, 300]]);
    assert.equal(r.missingIncome, 1);
    assert.equal(r.statements.length, 1);
    assert.deepEqual([r.statements[0].start, r.statements[0].end, r.statements[0].logged, r.statements[0].gap], ["2026-08-15", "2026-09-14", 420, null]);
    setStatementAmount("2026-09", "Card One", 455.5);
    assert.equal(monthReview("2026-09", { items: items, categoryOf: cat(items) }).statements[0].gap, 35.5);
    assert.equal(r.spent, 340);
    assert.equal(r.plannedSpend, 500, "the travel reserve stays out of a month's plan");
    assert.deepEqual(r.categories.map(function(c){ return c.category; }), ["Car", "Groceries"], "most over plan first");
  });
});

// September has two active days on the old line and eleven on the new one.
test("the monthly review prorates lines that begin or end during the month", function(){
  withState(function(items){
    var more = items.concat([
      { id: "old", what: "Old gym", amount: 60, freq: "Monthly", category: "Fun", endDate: "2026-09-02" },
      { id: "new", what: "New class", amount: 40, freq: "Monthly", category: "Fun", startDate: "2026-09-20" },
      { id: "late", what: "Ends late", amount: 25, freq: "Monthly", category: "Fun", endDate: "2026-09-30" }]);
    assert.equal(monthReview("2026-09", { items: more, categoryOf: cat(more), today: "2026-10-03" }).plannedSpend, 543.67);
  });
});

test("the review and its Budget vs actual report share a posted-spending basis", function(){
  withState(function(items){
    state.purchases = [{ id:"purchase", what:"Example home" }];
    state.projects = [{ id:"event", name:"Shared weekend" }];
    state.eventSharing = [{ id:"event", purchases:[{ transactionId:"shared", shares:[{ person:"household", cents:5000 }, { person:"friend", cents:5000 }] }] }];
    state.transactions.push(
      { id:"shared", date:"2026-09-09", amount:100, project:"event", linkedExpenseId:"g", account:"Card One" },
      { id:"refund", date:"2026-09-25", amount:-20, linkedExpenseId:"g" },
      { id:"one-off", date:"2026-09-30", amount:25, category:"One-offs" },
      { id:"reserve", date:"2026-09-08", amount:400, linkedExpenseId:"trip" },
      { id:"deposit", date:"2026-09-11", amount:50000, forProperty:"purchase", forCost:"deposit" },
      { id:"next-month", date:"2026-10-01", amount:900, linkedExpenseId:"g" }
    );
    const categoryOf = t => cat(items)(t) || t.category;
    const review = monthReview("2026-09", { items, categoryOf, today:"2026-10-03" });
    const report = budgetActualReport({ reviewMonth:"2026-09", budgetLines:items, categoryOf });
    // T-12: six September transactions, one of them set-aside (the $400 trip pot) — the
    // Spent total excludes it, so the count beside the meter must too.
    assert.equal(review.transactions, 5);
    assert.equal(review.spent, 445);
    assert.equal(review.plannedSpend, 500);
    assert.equal(review.statements[0].logged, 520, "bank reconciliation uses the full posted card charge");
    assert.equal(report.rows.find(r => r.cls === "total").cells.actual, review.spent);
    assert.deepEqual(report.drillRows.get("category:Groceries").rows.map(t => t.id), ["2", "shared", "refund"]);
    assert.deepEqual(report.drillRows.get("reserve").rows.map(t => t.id), ["reserve"]);
    assert.deepEqual(reportCsvRows(report).rows.at(-1), ["Set-aside spending", 400, "", ""]);
    const standard = budgetActualReport({ budgetLines:items, today:"2026-10-03", win: { start:"2026-09-01", end:"2026-09-30" } });
    assert.equal(standard.rows.find(r => r.cells.line === "Groceries").cells.actual, 330, "the standard report still uses the household share");
  });
});

test("the review is for last month until it's marked done", function(){
  withState(function(){
    assert.equal(reviewMonth("2026-10-03"), "2026-09");
    markReviewed("2026-09", true, "2026-10-03");
    assert.equal(reviewMonth("2026-10-03"), "2026-10");
    markReviewed("2026-09", false);
    assert.equal(reviewMonth("2026-10-03"), "2026-09");
  });
});

test("statement in a month: the cycle that closed within it", function(){
  assert.deepEqual(statementInMonth(15, "2026-09"), { start: "2026-08-15", end: "2026-09-14" });
  assert.deepEqual(statementInMonth(1, "2026-09"), { start: "2026-09-01", end: "2026-09-30" });
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
});

test("statement gaps use the prior observed balance, not the balance just imported on the closing day", function(){
  withState(function(){
    state.accounts = [{ id:"bank", name:"Bank One", type:"everyday", link:"asset:cash" }];
    state.assets = [{ id:"cash", category:"Cash", amount:1000, history:[{ date:"2026-09-01", value:1000 }] }];
    state.transactions = [
      { date:"2026-09-01", amount:100, account:"Bank One" },
      { date:"2026-09-20", amount:300, account:"Bank One" },
      { date:"2026-09-25", amount:-20, account:"Bank One" },
      { date:"2026-10-01", amount:400, account:"Bank One" }
    ];
    state.incomeLog = [{ date:"2026-09-27", amount:30, account:"Bank One" }];
    const saved = recordBankStatement(state, state.accounts[0], {date:"2026-09-30", balance:900}, []);
    assert.equal(setAccountBalance(state.accounts[0], 900, "2026-09-30"), true);
    const [bank] = bankBalanceReview("2026-09");
    assert.equal(bank.from, "2026-09-02");
    assert.equal(bank.calculated, 750);
    assert.equal(bank.gap, 150);
    state.transfers = [{ date:"2026-09-28", from:"Savings", to:"Bank One", amount:150 }];
    assert.equal(bankBalanceReview("2026-09")[0].gap, 0);
    assert.equal(recordBankStatement(state, state.accounts[0], {date:"2026-09-29", balance:0}, []), null);
    setBankStatement(state, saved.ym, saved.accountId, saved.before);
    assert.equal(bankBalanceReview("2026-09")[0].statement, null);
  });
});

test("a bank file can supply an independent opening balance before the first included movement", function(){
  withState(function(){
    state.accounts = [{ id:"bank", name:"Bank One", type:"savings" }];
    state.transactions = [{ date:"2026-09-20", amount:300, account:"Bank One" }];
    state.incomeLog = [];
    const rows = [{ date:"2026-09-23", direction:"credit", amount:100, balance:800 },
      { date:"2026-09-20", direction:"debit", amount:300, balance:700 }];
    recordBankStatement(state, state.accounts[0], { date:"2026-09-23", balance:800 }, rows);
    const [bank] = bankBalanceReview("2026-09");
    assert.deepEqual(bank.opening, { date:"2026-09-20", balance:1000 });
    assert.equal(bank.calculated, 700);
    assert.equal(bank.gap, 100);
  });
});

test("imported card reviews use statement rows, exclude repayments and flag unmatched ledger entries", () => {
  withState(items => {
    const card = state.accounts[0];
    card.id = "card";
    const [dayBefore, priorCycleDay, day, refund, payment] = ["2025-03-14","2025-03-15","2025-03-16","2025-03-20","2025-03-24"];
    const row = (date, amount, description, direction = "debit") => ({ date, amount, description, direction });
    const statement = cardStatementSnapshot({ start:day, end:"2025-04-14" }, [
      row(dayBefore, 70, "Workshop"), row(day, 130, "Grocer"),
      row(refund, 10, "Workshop Refund", "credit"), row(payment, 10, "Payment received", "credit")
    ]);
    setStatementAmount("2025-04", card.name, 900);
    const saved = setCardStatement(state, "2025-04", card.id, statement);
    state.transactions = [
      { date:dayBefore, amount:70, what:"Workshop", account:card.name },
      { date:priorCycleDay, amount:100, what:"Prior cycle", account:card.name },
      { date:day, amount:100, what:"One share", bankWhat:"Grocer", splitGroup:"a", account:card.name },
      { date:day, amount:30, what:"Other share", bankWhat:"Grocer", splitGroup:"a", account:card.name },
      { date:refund, amount:-10, what:"Workshop Refund", account:card.name },
      { date:payment, amount:8, what:"Unmatched", account:card.name }
    ];
    const review = () => monthReview("2025-04", { items }).statements[0];
    assert.deepEqual([review().start, review().from, review().statement, review().logged, review().gap],
      [day,dayBefore,190,190,0]);
    assert.deepEqual(review().extras.map(tx => tx.what), ["Unmatched"]);
    state.transactions.splice(4, 1);
    assert.equal(review().missing, 1);
    assert.equal(review().gap, -10);
    setStatementAmount("2025-04", card.name, 195);
    assert.equal(review().statement, 195);
    setStatementAmount("2025-04", card.name, "");
    assert.equal(review().statement, 190);
    setCardStatement(state, saved.ym, saved.accountId, saved.before, saved.end);
    assert.equal(review().statement, 900);
  });
});

test("two statements for the same card can close in one month and keep their own totals", () => {
  withState(items => {
    const card = state.accounts[0];
    card.id = "card";
    const ym = "2025-04", first = { start:"2025-03-02", end:"2025-04-01", entries:null };
    const second = { start:"2025-04-02", end:"2025-04-30", entries:null, manualDates:true };
    state.transactions = [
      { date:"2025-03-20", amount:150, account:card.name },
      { date:"2025-04-02", amount:90, account:card.name }
    ];
    setCardStatement(state, ym, card.id, second);
    const saved = setCardStatement(state, ym, card.id, first);
    card.statementStartDay = 22;
    const rows = () => monthReview(ym, { items }).statements;
    assert.deepEqual(rows().map(r => [r.start, r.end, r.logged, r.statement]), [
      [first.start, first.end, 150, null], [second.start, second.end, 90, null]
    ]);
    setStatementAmount(ym, card.name, 150, first.end);
    setStatementAmount(ym, card.name, 95, second.end);
    assert.deepEqual(rows().map(r => [r.statement, r.gap]), [[150,0],[95,5]]);
    setCardStatement(state, ym, card.id, saved.before, first.end);
    assert.deepEqual(rows().map(r => [r.end, r.statement]), [[second.end,95]]);
  });
});

// ---------------- Today fixes T-6, T-12 ----------------
test("income is only missing once its payday has passed; pay still to come is said (T-6)", function(){
  var keep = state;
  try {
    setState(migrateState(demoHousehold("2026-12-11")));
    recalcComputedItems();
    demoReceipts(state, "2026-12-11", incomeTargets());
    // 11 Dec: Alex's pay is due the 15th, Sam's the 16th, rent has arrived. Nothing is
    // missing yet, and $13,276 of pay is still to come.
    var early = monthReview("2026-12", { today: "2026-12-11" });
    assert.equal(early.missingIncome, 0);
    assert.equal(early.payStillToCome, 13276);
    assert.equal(early.incomeReceived, 2377.7);
    // 17 Dec: both paydays have passed with nothing logged — now it is missing, and nothing
    // is still to come.
    var late = monthReview("2026-12", { today: "2026-12-17" });
    assert.equal(late.missingIncome, 2);
    assert.equal(late.payStillToCome, 0);
  } finally { setState(keep); }
});

test("a line with no schedule is still flagged missing, as before (T-6)", function(){
  withState(function(items){
    // Tutoring has no pay day set: the app cannot know its payday, so it stays flagged.
    var r = monthReview("2026-09", { items: items, categoryOf: cat(items), today: "2026-10-03" });
    assert.equal(r.missingIncome, 1);
  });
});

test("income differences track the amounts accepted and ignore rounding",()=>withState(items=>{
  const row={date:"2026-09-14",amount:1,target:"income:t"};
  state.incomeLog=[row];
  const diff=()=>monthReview("2026-09",{items,today:"2026-10-03"}).incomeDifferences[0];
  assert.equal(diff().accepted,false);
  state.monthReviews["2026-09"]={acceptedIncome:[diff().signature]};
  assert.equal(diff().accepted,true);
  row.amount=290;
  assert.equal(diff().accepted,false);
  row.amount=298;
  assert.equal(diff(),undefined);
  row.amount=302.01;
  assert.equal(diff().accepted,false);
}));

test("irregular deposits count once in the month received without increasing regular expectations",()=>{
  withState(items=>{
    state.income.push({id:"extra",what:"Consulting",incomeType:"Net",irregular:true,amount:1200,freq:"Yearly"});
    for(const date of ["2026-09-25","2026-10-01"])state.incomeLog.push({id:date,target:"income:extra",date,amount:525.25});
    const r=monthReview("2026-09",{items,today:"2026-10-03"});
    assert.deepEqual([r.regularReceived,r.extraReceived,r.incomeReceived,r.incomePlanned],[4950,525.25,5475.25,5300]);
    assert.equal(r.extras.length,1);
  });
});

test("a late entry changes the reviewed figures until acknowledged",()=>{
  withState(()=>{
    markReviewed("2026-09",true,"2026-10-01");
    state.transactions.push({id:"late",amount:37,date:"2026-09-30"});
    const review=()=>monthReview("2026-09",{today:"2026-10-02"});
    assert.deepEqual(review().changes.map(c=>c.value-c.before),[37]);
    markReviewed("2026-09",true,"2026-10-02");
    assert.deepEqual(review().changes,[]);
  });
});

test("linked hours model one salary, family taxes and HELP without editing income",async t=>{
  const {householdHours}=await import("../src/calc/decisionlab.js");
  const previous=state;
  t.after(()=>setState(previous));
  setState(migrateState(demoHousehold("2026-12-11")));
  state.tax.familyThresholds=true;
  state.tax.settings.Alex={...state.tax.settings.Alex,helpBalance:50000};
  const line=state.income.find(i=>i.id==="demo-pay-alex");
  const original=structuredClone(state.income);
  const result=householdHours(line,20,[]);
  assert.ok(result.before.help>result.after.help);
  assert.ok(result.before.tax>result.after.tax);
  assert.ok(result.monthly>0 && result.monthly<1960);
  assert.ok(result.netSuperLoss>0);
  assert.deepEqual(state.income,original);
  assert.equal(householdHours(null,20,[]),null);
});
