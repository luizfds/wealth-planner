import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { purchaseCheck, purchaseCheckQuestion, purchaseProject } from "../src/calc/purchasecheck.js";
import { accountForecast } from "../src/calc/dailyforecast.js";

const today = "2026-06-09";
test("Pip prefills a dated purchase without taking over monthly budget questions", () => {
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
