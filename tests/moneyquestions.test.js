import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerMoneyQuestion } from "../src/calc/moneyquestions.js";

const lines = [
  { id:"food", what:"Groceries", classification:"Needs", amount:300, freq:"Monthly", category:"Groceries" },
  { id:"cafes", what:"Coffee and cafés", classification:"Wants", amount:100, freq:"Monthly", category:"Eating out" },
  { id:"tickets", what:"Show tickets", classification:"Wants", amount:60, freq:"Monthly", irregular:true },
  { id:"bill", what:"Internet", amount:50, freq:"Monthly", dueDay:6, billKind:"bill" }
];
const row = (linkedExpenseId,date,amount)=>({linkedExpenseId,date,amount});
const options = {
  household:{ transactions:[row("food","2026-11-02",80),row("cafes","2026-11-02",30),row("cafes","2026-11-06",9),
    row("tickets","2026-11-02",60),row("food","2026-10-01",50),row("cafes","2026-10-03",15),row("cafes","2026-10-18",120)],
    transfers:[{date:"2026-11-02",amount:900}], income:[{what:"Pay",freq:"Monthly",payDay:10,amount:900}] },
  lines, categories:["Groceries","Eating out"], today:"2026-11-05", baseMonth:"2026-11", monthlyOf:line=>line.amount
};
const ask = (question,context = null,opts = options)=>answerMoneyQuestion(question,opts,context);

test("reads spending and returns an exact transaction window for follow-ups",()=>{
  const first = ask("How much did I spend on groceries this month?");
  assert.equal(first.title,"$80.00 spent · Groceries");
  assert.deepEqual(first.source,{kind:"transactions",from:"2026-11-01",to:"2026-11-05",category:"Groceries",line:""});
  assert.equal(ask("What about last month?",first.context).title,"$50.00 spent · Groceries");
  assert.equal(ask("And Eating out?",first.context).title,"$30.00 spent · Eating out");
  assert.equal(ask("How much did I spend this month?").title,"$170.00 spent");
  assert.equal(ask("How much did I spend buying an apartment?").source,null);
});

test("compares the same days and uses the monthly budget treatment for Lifestyle",()=>{
  const changes = ask("Why did I spend more on Lifestyle this month?");
  assert.equal(changes.title,"$15.00 more spent · Lifestyle");
  assert.match(changes.detail,/1 Oct to 5 Oct 2026/);
  assert.deepEqual(changes.rows,[{label:"Coffee and cafés",value:"+$15.00"}]);
  const remaining = ask("How much is left for Lifestyle?");
  assert.equal(remaining.title,"$61.00 left · Lifestyle");
  assert.equal(ask("What’s left for groceries?").title,"$220.00 left · Groceries");
  assert.match(ask("How much is left on Show tickets?").title,/set-aside/);
  assert.match(ask("How did spending change in September 2026?").title,/isn’t enough logged/);
});

test("bills use the calendar, including linked automatic payments and the next scheduled pay",()=>{
  const extra = { ...options, household:{...options.household, autoPayments:[{id:"auto",line:"bill",from:"Cash",to:"Example loan",what:"Internet direct debit",start:"2026-11-07",freq:"Monthly",amount:50}] } };
  const bills = ask("What bills are due before payday?",null,extra);
  assert.equal(bills.title,"$50.00 across 1 bill");
  assert.match(bills.detail,/before payday on 10 Nov 2026/);
  assert.deepEqual(bills.rows,[{label:"Internet direct debit · 7 Nov 2026",value:"$50.00"}]);
  assert.equal(ask("What bills are due today?").title,"No bills found");
  assert.equal(ask("What bills are due before payday?",null,{...options,household:{transactions:[]}}).source.kind,"income");
});

test("asks for clarification or offers supported questions instead of guessing a value",()=>{
  assert.equal(ask("What should I invest in?").source,null);
  assert.equal(ask("Delete shopping transactions").source,null);
  assert.equal(ask("How much did I spend today?").source,null);
  assert.equal(ask("Why is my account balance down?").source,null);
  assert.equal(ask("How much did I spend at Glimmerway?").source,null);
  assert.equal(ask("How much did I spend on Groceries and Eating out?").source,null);
  assert.equal(ask("How much did I spend in 2026-99?").source,null);
});
