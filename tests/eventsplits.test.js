import "./_env.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { allocateShares, budgetTransactions, eventBudgetTransactions, eventPersonInUse, recordRepayment, removeRepayment, sharedCostsByLine, sharingSummary, suggestEventRepayment } from "../src/calc/eventsplits.js";
import { state as appState, setState } from "../src/state.js";
import { budgetActualReport } from "../src/calc/reports.js";
import { fileProject, availableEventBudgets } from "../src/calc/projects.js";
import { removeTrip, tripSpend } from "../src/calc/trips.js";
import { monthSplit, potFor } from "../src/calc/budgetsplit.js";

function fixture(){
  const event = { id:"weekend", lineId:"travel", budget:400 };
  const even = ["household", "maya", "ben"].map(person => ({ person, cents:1 }));
  const group = { id:event.id, people:[{id:"maya",name:"Maya"},{id:"ben",name:"Ben"}], purchases:[
    {id:"stay", transactionId:"hotel", paidBy:"household", shares:even},
    {id:"meal", what:"Dinner", date:"2026-11-15", amount:180, paidBy:"maya", shares:even}
  ] };
  const state = { trips:[event], projects:[], eventSharing:[group], transfers:[], incomeLog:[],
    transactions:[{ id:"hotel", trip:event.id, linkedExpenseId:event.lineId, amount:600, date:"2026-11-03" }] };
  return { state, event, group };
}

test("split cents reconcile exactly for both charges and refunds", () => {
  const even = ["household", "maya", "ben"].map(person => ({ person, cents:1 }));
  assert.deepEqual(allocateShares(1000,even).map(x => x.cents), [334,333,333]);
  assert.deepEqual(allocateShares(-1000,even).map(x => x.cents), [-334,-333,-333]);
});

test("a peer purchase counts towards the event and a bank purchase retains its cash amount", () => {
  const {state,event,group} = fixture();
  assert.equal(tripSpend(event, eventBudgetTransactions(state,event)), 260);
  assert.equal(state.transactions[0].amount, 600);
  assert.equal(state.transactions.length, 1);
  const totals = sharingSummary(group, state.transactions, []);
  assert.equal(totals.total, 78000);
  assert.equal(totals.balance, 34000);
  assert.deepEqual(totals.due.map(({from,to,amount}) => [from,to,amount]), [["maya","household",8000],["ben","household",26000]]);
  state.transactions.push({ id:"refund", trip:event.id, amount:-60, date:"2026-11-18", refundOf:"hotel" });
  assert.equal(tripSpend(event, eventBudgetTransactions(state,event)), 240);
  assert.equal(sharingSummary(group, state.transactions, []).total, 72000);
  state.transactions[0].trip = "other";
  assert.equal(tripSpend(event, eventBudgetTransactions(state,event)), 0);
});

test("matching a partial repayment keeps account cash and restores the bank row on unlink", () => {
  const {state,event,group} = fixture();
  const row = { id:"credit", date:"2026-11-18", what:"Bank transfer", amount:100, account:"Everyday", target:"income:example" };
  state.incomeLog.push(row);
  const payment = recordRepayment(state,event.id,{from:"ben",to:"household"},"settle",{key:"incomeLog",row});
  assert.equal(payment.to,"Everyday");
  assert.equal(payment.amount,100);
  assert.deepEqual(state.incomeLog,[]);
  assert.equal(tripSpend(event,eventBudgetTransactions(state,event)),260);
  assert.equal(sharingSummary(group,state.transactions,state.transfers).balance,24000);
  assert.equal(recordRepayment(state,event.id,{from:"ben",to:"household",amount:200},"extra"), null);
  assert.deepEqual(removeRepayment(state,payment),["transfers","incomeLog"]);
  assert.deepEqual(state.incomeLog,[row]);
  assert.equal(state.transfers.length,0);
});


test("Budget charges each purchase month and keeps later repayments out of the pot arithmetic", () => {
  const {state,event} = fixture();
  const line = { id:event.lineId, irregular:true, freq:"Monthly", amount:0, potFrom:"2026-10-31", potStart:1000, classification:"Wants" };
  const unrelated = { id:"other-expense", linkedExpenseId:"groceries", amount:50, date:"2026-11-04" };
  state.transactions.push(unrelated);
  const costs = budgetTransactions(state);
  assert.equal(costs.find(row => row.id === "hotel").amount,200);
  assert.equal(costs.find(row => row.what === "Dinner").amount,60);
  assert.equal(costs.find(row => row.id === unrelated.id),unrelated);
  assert.equal(state.transactions[0].amount,600);
  assert.equal(state.transactions.length,2);
  assert.equal(potFor(line,costs,"2026-11-30").balance,740);
  assert.equal(monthSplit([{...line,irregular:false}],costs,"2026-11").lifestyle.spent,260);

  recordRepayment(state,event.id,{from:"ben",to:"household",amount:100,date:"2026-12-06"},"later");
  assert.equal(sharedCostsByLine(state,"2026-11-30").get(line.id).collect,34000);
  assert.equal(sharedCostsByLine(state,"2026-12-06").get(line.id).collect,24000);
  assert.equal(potFor(line,budgetTransactions(state),"2026-11-30").balance,740);
  assert.equal(potFor(line,budgetTransactions(state),"2026-12-06").balance,740);
  assert.equal(monthSplit([{...line,irregular:false}],budgetTransactions(state),"2026-12").lifestyle.spent,0);
});

test("a pot shows what to collect and what to pay on separate events", () => {
  const {state,event} = fixture();
  const other = {...event,id:"meal"};
  state.trips.push(other);
  state.eventSharing.push({id:other.id,people:[{id:"sam",name:"Sam"}],purchases:[
    {id:"dinner",paidBy:"sam",amount:50,date:"2026-11-20",shares:[{person:"household",cents:1},{person:"sam",cents:1}]}
  ]});
  assert.deepEqual(sharedCostsByLine(state,"2026-11-30").get(event.lineId), {collect:34000,pay:2500});
  assert.deepEqual(sharedCostsByLine(state,"2026-11-18").get(event.lineId), {collect:34000,pay:0});
  state.trips = [];
  assert.equal(budgetTransactions(state),state.transactions);
  assert.equal(sharedCostsByLine(state,"2026-11-30").size,0);
});

test("repayment suggestions use the payer, event reference and amount across every grouped credit", () => {
  const weekend = { eventName:"Weekend away", payerName:"Ben", amount:26000 };
  const beach = { eventName:"Beach trip", payerName:"Ben", amount:12000 };
  const others = { eventName:"Weekend away", payerName:"Benjamin", amount:9000 };
  const match = (amount, ...descriptions) => suggestEventRepayment(descriptions.map(description => ({ description })), [weekend, beach, others], amount);
  assert.deepEqual(match(10000, "OSKO: BEN WEEKEND REPAYMENT"), { matches:[weekend], eventWord:"weekend" });
  assert.deepEqual(match(8000, "Ben transfer").matches, [weekend, beach]);
  assert.deepEqual(match(8000, "Benjamin transfer").matches, [others]);
  assert.deepEqual(match(8000, "Weekend repayment").matches, []);
  assert.deepEqual(match(14000, "Ben beach repayment").matches, [], "an explicit reference to a smaller balance should not suggest another event");
  assert.deepEqual(match(10000, "Ben weekend", "Ben beach").matches, [weekend, beach]);
  assert.deepEqual(match(10000, "Ben weekend", "Other payer").matches, []);
});

test("event people are kept when they paid, shared a purchase or appear on either side of a repayment", () => {
  const group = { id:"weekend", purchases:[{ paidBy:"alex", shares:[{person:"sam", cents:1}] }] };
  const transfers = [
    { eventRepayment:{ eventId:"weekend", from:"jules", to:"riley" } },
    { eventRepayment:{ eventId:"other", from:"drew", to:"household" } }
  ];
  for(const person of ["alex", "sam", "jules", "riley"]) assert.equal(eventPersonInUse(group, transfers, person), true);
  assert.equal(eventPersonInUse(group, transfers, "drew"), false);
});

test("shared refunds and repayments keep their event through edits, and Budget vs actual uses the same share", () => {
  const { state, event, group } = fixture();
  const shared = state.transactions[0];
  const refund = { id:"refund", trip:event.id, refundOf:shared.id, linkedExpenseId:event.lineId, amount:-150, date:"2026-11-19" };
  state.projects.push({ id:"new", budget:1000 });
  state.transactions.push(refund);
  const payment = recordRepayment(state,event.id, { from:"ben", to:"household", amount:30, date:"2026-11-22" }, "repay");
  assert.ok(payment);
  const before = sharingSummary(group, state.transactions, state.transfers);
  assert.equal(fileProject(state, shared, "new"), false);
  assert.equal(fileProject(state, refund, ""), false);
  assert.equal(removeTrip(state, event.id), false);
  event.archived = true;
  assert.deepEqual(availableEventBudgets(state).map(e => e.id), ["new"]);
  assert.equal(sharingSummary(group, state.transactions, state.transfers).balance, before.balance);
  assert.equal(before.activity.get("household").received, 3000);
  setState({ ...appState, ...state });
  const report = budgetActualReport({ today:"2026-11-30", win:{ start:"2026-11-01", end:"2026-11-30", label:"November" },
    budgetLines:[{ id:event.lineId, what:"Holidays", amount:400, freq:"Monthly" }] });
  assert.equal(report.rows[0].cells.actual, 210);
  assert.equal(shared.amount, 600);
});
