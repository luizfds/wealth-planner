import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { purchaseCheck, purchaseCheckQuestion, purchaseProject, splitPurchaseQuestion, splitPurchaseProject, checkSplitPurchase, upcomingSplitPayment } from "../src/calc/purchasecheck.js";
import { accountForecast } from "../src/calc/dailyforecast.js";

const today = "2026-06-09";
test("Kit prefills a dated purchase without taking over monthly budget questions", () => {
  assert.deepEqual(purchaseCheckQuestion("Can I afford $800 for tyres this Friday?", today),
    { amount:800, date:"2026-06-12", name:"tyres" });
  assert.equal(purchaseCheckQuestion("Can I spend $20 on dinner this month?", today),null);
  assert.equal(purchaseCheckQuestion("Can I afford $8,0 on tyres tomorrow?", today),null);
});

function example(){
  return {
    assets:[{ id:"cash", category:"Cash", amount:4200, history:[{ date:today, value:4200 }] }],
    accounts:[{ id:"bank", name:"Everyday", type:"everyday", link:"asset:cash", buffer:500 }],
    incomeLog:["2026-05-12","2026-05-26",today].map(date => ({ target:"income:pay", account:"Everyday", date, amount:4200 })),
    projects:[purchaseProject({ name:"Insurance", date:"2026-06-19", amount:3250, accountId:"bank" },"insurance")]
  };
}
test("a Friday purchase breaches the buffer and fits after expected pay", () => {
  const st = example();
  const draft = { accountId:"bank", amount:800, date:"2026-06-12", name:"Tyres" };
  const result = purchaseCheck(st, draft, today);
  assert.deepEqual([result.fits,result.low.balance,result.room,result.first,result.dependsOnPay],
    [false,150,450,"2026-06-23",true]);
  assert.equal(result.laterBill,"Insurance · Insurance");
  assert.equal(purchaseCheck(st,{ ...draft, amount:450 },today).fits,true);
  assert.equal(purchaseCheck(st,{ ...draft, date:"2026-12-01" },today).issue,"input");
  delete st.accounts[0].buffer;
  assert.equal(purchaseCheck(st,draft,today).issue,"buffer");
});

test("a saved purchase enters the existing forecast as one payment on the chosen account", () => {
  const st = example();
  const draft = { name:"Tyres", amount:800, date:"2026-06-23", accountId:"bank" };
  st.projects.push(purchaseProject(draft,"tyres"));
  const points = accountForecast(st,st.accounts[0],today,30).points;
  const debits = points.flatMap(day => day.events.filter(event => event.eventId === "tyres").map(event => [day.date,event.amount]));
  assert.deepEqual(debits,[["2026-06-23",-800]]);
});

const staged = { name:"Example furniture", amount:800, percent:25, depositDate:today,
  balanceDate:"2026-06-23", accountId:"bank" };

test("Kit recognises a deposit and balance without guessing a payment date", () => {
  assert.deepEqual(splitPurchaseQuestion("Can we pay the 25% deposit this month and the balance before delivery?"),
    { percent:25, amount:"" });
  assert.deepEqual(splitPurchaseQuestion("Can we pay a 25% deposit on $2,400 total and the balance before delivery?"),
    { percent:25, amount:2400 });
  assert.equal(splitPurchaseQuestion("Can I spend $20 on dinner this month?"),null);
  assert.equal(splitPurchaseQuestion("What was my mortgage deposit and balance?"),null);
  assert.equal(splitPurchaseProject({ ...staged, balanceDate:"2026-06-08" },"bad",today),null);
  assert.equal(splitPurchaseProject({ ...staged, balanceDate:"2026-10-29" },"bad",today),null);
  assert.equal(splitPurchaseProject({ ...staged, amount:.03, percent:5 },"bad",today),null);
  assert.deepEqual(splitPurchaseProject({ ...staged, amount:100.03 },"round",today).items.map(item => item.budget),[25.01,75.02]);
});

test("Kit compares both payments on the same forecast, then saving produces the same daily figures", () => {
  const st = example(), account = st.accounts[0];
  const original = purchaseCheck(st, { ...staged, date:"2026-06-12" }, today);
  assert.equal(original.fits,false);
  const split = splitPurchaseProject(staged,"example-kit-purchase",today);
  const result = checkSplitPurchase(st,split,today);
  assert.equal(result.fits,true);
  assert.equal(result.dependsOnPay,true);
  assert.deepEqual(result.baseline,{ date:"2026-06-19", balance:950 });
  assert.deepEqual(result.low,{ date:"2026-06-19", balance:750 });
  assert.deepEqual(result.payments.map(payment=>[payment.date,payment.amount]),[[today,200],["2026-06-23",600]]);
  st.projects.push(split);
  const fromAccount = accountForecast(st,account,today,90);
  assert.deepEqual(fromAccount.lowest,result.low);
  assert.deepEqual(fromAccount.points.flatMap(day => day.events.filter(event => event.eventId === split.id).map(event => [day.date,event.amount])),
    [[today,-200],["2026-06-23",-600]]);
});

test("the Today reminder respects its window and clears the matched deposit", () => {
  const st = example();
  const split = splitPurchaseProject(staged,"example-kit-purchase",today);
  st.projects.push(split);
  assert.equal(upcomingSplitPayment(st,today).what,"Example furniture · Deposit");
  st.transactions = [{ id:"example-deposit", project:split.id, eventItemId:split.items[0].id, date:today, amount:200, account:"Everyday" }];
  assert.equal(upcomingSplitPayment(st,today),null);
  assert.equal(upcomingSplitPayment(st,"2026-06-16").what,"Example furniture · Balance");
  split.archived = true;
  assert.equal(upcomingSplitPayment(st,"2026-06-16"),null);
});


test("staged comparison distinguishes an existing gap from extra shortfall caused by a purchase", () => {
  const st = example();
  st.accounts[0].buffer = 1000;
  const result = checkSplitPurchase(st,splitPurchaseProject(staged,"example-payment",today),today);
  assert.equal(result.baselineBelow.date,"2026-06-19");
  assert.equal(result.baselineBelow.balance,950);
  assert.equal(result.shortfall,250);
  assert.equal(result.addedShortfall,200);
});
