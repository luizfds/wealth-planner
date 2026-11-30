import "./_env.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { allocateShares, eventBudgetTransactions, recordRepayment, removeRepayment, sharingSummary } from "../src/calc/eventsplits.js";
import { tripSpend } from "../src/calc/trips.js";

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
