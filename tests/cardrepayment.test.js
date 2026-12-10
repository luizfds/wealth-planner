import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { billsForMonth, cardPaymentsForMonth } from "../src/calc/bills.js";
import { accountForecast } from "../src/calc/dailyforecast.js";
import { paydayWindow } from "../src/calc/payday.js";
import { purchaseCheck } from "../src/calc/purchasecheck.js";

const today = "2026-06-09";
function example(){
  return {
    assets:[{ id:"cash", category:"Cash", amount:2400, history:[{ date:today, value:2400 }] }],
    accounts:[{ id:"bank", name:"Everyday", type:"everyday", link:"asset:cash", buffer:500 },
      { id:"card", name:"Example Card", type:"credit", statementStartDay:8, payDay:25, autoPayFrom:"Everyday" }],
    monthReviews:{"2026-06":{ cardStatements:{ card:[{ start:"2026-05-08", end:"2026-06-07",
      repayment:{ due:"2026-06-12", amount:950, accountId:"bank" } }] } }},
    transfers:[{ date:today, amount:150, fromId:"bank",toId:"card" },
      { date:"2026-06-10", amount:900, fromId:"bank",toId:"card" },
      { date:today, amount:60, fromId:"other",toId:"card" },
      { date:"2026-06-07", amount:100, fromId:"bank",toId:"card" }],
    transactions:[{ date:"2026-05-28", amount:500, account:"Example Card" }]
  };
}

test("Bills, Payday Plan and the purchase check share the remaining confirmed payment", () => {
  const st = example();
  const bills = billsForMonth([], st.transactions, "2026-06", today, st);
  assert.deepEqual(bills.cardPayments.map(p=>[p.date,p.from,p.amount,p.logged]),[["2026-06-12","Everyday",800,150]]);
  const balance = accountForecast(st, st.accounts[0], today, 20);
  assert.deepEqual(balance.points.flatMap(p=>p.events.filter(e=>e.kind==="card").map(e=>[e.date,e.amount])),[["2026-06-12",-800]]);
  assert.equal(paydayWindow(st,{pay:{amount:2400},account:st.accounts[0],next:"2026-06-24"},today,{committed:0,householdRoom:2400}).available,1100);
  const result = purchaseCheck(st,{date:today,amount:1200,accountId:"bank"},today,{});
  assert.equal(result.low.balance,400);
  assert.equal(result.fits,false);
});

test("a date shift across a month boundary replaces the old cycle’s estimate", () => {
  const st = example();
  st.monthReviews["2026-06"].cardStatements.card[0].repayment.due = "2026-07-02";
  const payments = month => cardPaymentsForMonth(st.accounts,st.transactions,st.transfers,month,today,null,st.monthReviews);
  assert.deepEqual(payments("2026-06"),[]);
  st.transactions.push({ date:"2026-06-20", amount:200, account:"Example Card" });
  assert.deepEqual(payments("2026-07").map(p=>[p.date,p.amount,p.confirmed === true]),
    [["2026-07-02",800,true],["2026-07-25",200,false]]);
});

test("fully paid and overdue imported payments do not charge the old estimate", () => {
  const st = example();
  const before = accountForecast(st,st.accounts[0],"2026-06-13",20).points[0];
  assert.deepEqual(before.events.filter(e=>e.kind==="card").map(e=>e.amount),[]);
  st.transfers.splice(1,1);
  const after = accountForecast(st,st.accounts[0],"2026-06-13",20);
  assert.deepEqual(after.points[0].events.filter(e=>e.kind==="card").map(e=>e.amount),[-800]);
});

test("a transfer used for a confirmed payment does not settle the next estimate", () => {
  const st = example();
  Object.assign(st.accounts[1], { payDay:12, autoPayFrom:"" });
  st.monthReviews["2026-06"].cardStatements.card[0].repayment.due = "2026-07-02";
  st.transactions.push({ date:"2026-06-20", amount:200, account:"Example Card" });
  st.transfers = [{ date:"2026-07-07", amount:950, from:"Everyday", to:"Example Card" }];
  const payments = cardPaymentsForMonth(st.accounts,st.transactions,st.transfers,"2026-07","2026-07-08",null,st.monthReviews);
  assert.deepEqual(payments.map(p=>[p.date,p.paid,p.amount]),[["2026-07-02",true,950],["2026-07-12",false,200]]);
});
