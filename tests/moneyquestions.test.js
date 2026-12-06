import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerMoneyQuestion, answerPipBudgetTrial, answerPipCommand, answerPipQuestion } from "../src/calc/moneyquestions.js";
import { demoHousehold } from "../src/calc/demo.js";
import { PIP_COMMANDS, pipCommandMatches, pipConversationReply, readPipCommand } from "../src/calc/pipcommands.js";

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

test("slash commands browse by name and use the same saved records as typed questions",()=>{
  const run = input=>{
    const {command,args} = readPipCommand(input);
    return answerPipCommand(command,args,options,null);
  };
  assert.equal(readPipCommand("How much at the shop?"),null);
  assert.equal(readPipCommand("/help").help,true);
  assert.deepEqual(pipCommandMatches("/ba").map(command=>command.name),["balance"]);
  assert.equal(pipCommandMatches("/missing").length,0);
  assert.equal(pipCommandMatches("/").length,PIP_COMMANDS.length);
  assert.equal(run("/SPENDING groceries last month").title,"$50.00 spent · Groceries");
  assert.equal(run("/budget groceries").title,"$220.00 left · Groceries");
  assert.equal(run("/bills today?").title,"No bills found");
  assert.match(run("/bills Example provider").title,/Which bills/);
  assert.equal(run("/balance").source.kind,"accounts");
  assert.equal(run("/income").source.direction,"in");
  assert.equal(run("/largest").title,"Largest purchases");
  assert.equal(run("/breakdown").rows[0].label,"Groceries");
  assert.match(run("/compare Lifestyle").title,/Lifestyle/);
  assert.equal(run("/breakdown made-up shopping line").source,null);
  assert.equal(ask("How much did I spend in total?").title,"$170.00 spent");
});

test("Pip can greet, describe its commands and offer the source from the last answer",()=>{
  const source = {kind:"transactions",from:"2026-11-01",to:"2026-11-05"};
  assert.match(pipConversationReply("Hi, Pip!").detail,/mind/);
  assert.equal(pipConversationReply("Thanks for that").detail,"Anytime.");
  assert.equal(pipConversationReply("What can you help me with?").commands,true);
  assert.match(pipConversationReply("So, what can you do?").detail,/spending, budgets, bills/);
  assert.equal(pipConversationReply("So what can you do?").commands,true);
  for(const question of ["Who are you?","Who is Pip?"]){
    assert.match(pipConversationReply(question).detail,/I’m Pip, your Wealth Planner assistant/);
  }
  assert.deepEqual(pipConversationReply("Where did that come from?",source).source,source);
  assert.equal(pipConversationReply("How much did I spend?",source),null);
});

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
  assert.match(ask("What bills are due in the next 12 days?").detail,/17 Nov 2026/);
  assert.equal(ask("What bills are due before payday?",null,{...options,household:{transactions:[]}}).source.kind,"income");
});

test("asks for clarification or offers supported questions instead of guessing a value",()=>{
  assert.equal(ask("What should I invest in?").source,null);
  assert.equal(ask("Delete shopping transactions").source,null);
  assert.match(ask("Why is my account balance down?").title,/current account balance/);
  assert.match(ask("How much did I spend at Glimmerway?").title,/No spending logged/);
  assert.equal(ask("How much did I spend on Groceries and Eating out?").source,null);
  assert.equal(ask("How much did I spend in 2026-99?").source,null);
});

test("understands short follow-ups, merchants, weeks, rolling dates and explicit dates",()=>{
  const household = {...options.household, transactions:options.household.transactions.concat({date:"2026-11-04",what:"Example Café",amount:20,linkedExpenseId:"cafes"})};
  const opts = {...options,household};
  const merchant = ask("How much at Example Cafe this week?",null,opts);
  assert.match(merchant.title,/^\$20\.00 spent/);
  assert.equal(merchant.source.text,"example cafe");
  assert.equal(merchant.source.from,"2026-11-02");
  assert.equal(merchant.source.to,"2026-11-05");
  assert.equal(ask("Groceries last month?").title,"$50.00 spent · Groceries");
  assert.equal(ask("How much did I spend today?").source.from,"2026-11-05");
  assert.equal(ask("Spent from 2026-11-02 to 2026-11-04?",null,opts).title,"$190.00 spent");
  assert.equal(ask("How much have I spent in the past 2 days?",null,opts).title,"$20.00 spent");
  assert.equal(ask("How much did I spend at Example Cafe in the last 30 days?",null,opts).title,"$20.00 spent · Example Café");
  assert.equal(ask("How much did I spend at Example Cafe during this month?",null,opts).source.text,"example cafe");
  assert.equal(ask("How much did I spend on 2026-02-30?").source,null);
  assert.equal(ask("What about last week?",merchant.context,opts).source.text,"example cafe");
});

test("ranks complete split purchases once and groups recorded spending by category",()=>{
  const purchase = {date:"2026-11-02",what:"Example Household",splitWhat:"Example Household",splitGroup:"sample-charge",account:"Example Card"};
  const household = {...options.household, transactions:options.household.transactions.concat(
    {...purchase,amount:80,linkedExpenseId:"food"},{...purchase,amount:40,linkedExpenseId:"cafes"})};
  const opts = {...options,household};
  const top = ask("Biggest purchases this month",null,opts);
  assert.equal(top.rows[0].value,"$120.00");
  assert.equal(top.rows.filter(row=>row.label.startsWith("Example Household")).length,1);
  const breakdown = ask("Where did my money go this month?",null,opts);
  assert.equal(breakdown.rows[0].label,"Groceries");
  assert.equal(breakdown.rows[0].value,"$160.00");
});

test("shows recorded income and the rolled account balance, including the source",()=>{
  const household = {...options.household,
    accounts:[{id:"debit",name:"Example Debit",type:"everyday",link:"asset:sample"},{id:"missing",name:"Example Card",type:"credit"}],
    assets:[{id:"sample",category:"Cash",amount:400,history:[{date:"2026-11-01",value:400}]}],
    transactions:[{date:"2026-11-02",amount:50,account:"Example Debit"}],
    incomeLog:[{date:"2026-11-03",target:"income:sample",amount:200,account:"Example Debit"},{date:"2026-10-28",target:"income:sample",amount:150,account:"Example Debit"}]};
  const opts = {...options,household,incomeLabels:()=>[{key:"income:sample",label:"Example pay"}]};
  const moneyIn = ask("How much income did I receive in Example Debit last month?",null,opts);
  assert.equal(moneyIn.title,"$150.00 received");
  assert.equal(moneyIn.source.direction,"in");
  assert.equal(moneyIn.source.account,"Example Debit");
  const cash = ask("What is the balance in Example Debit?",null,opts);
  assert.equal(cash.source.kind,"accounts");
  assert.equal(cash.rows[0].value,"$550.00");
  assert.match(cash.rows[0].label,/recorded 1 Nov 2026/);
  assert.match(ask("Show my credit card balance",null,opts).rows[0].value,/No current balance/);
});

test("the Pip trial carries the budget and transaction source through a purchase comparison",()=>{
  const today = "2026-12-05";
  const household = demoHousehold(today,{pipTrial:true});
  const opts = { household,lines:household.shared,today };
  const first = answerPipBudgetTrial("Can I spend $90 on dinner this weekend?",opts);
  assert.equal(first.title,"$38.00 left after the purchase · Eating out");
  assert.deepEqual(first.source,{kind:"budget",month:"2026-12"});
  assert.equal(first.rows.find(row=>row.label==="Left now").value,"$128.00");
  const inclusion = answerPipBudgetTrial("Does that include Friday’s takeaway?",opts,first.budgetContext);
  assert.deepEqual(inclusion.rows,[{label:"Friday’s takeaway",value:"$42.00"}]);
  assert.deepEqual(inclusion.source,{kind:"transactions",from:"2026-12-04",to:"2026-12-04",line:"demo-eating",text:"takeaway"});
  const revised = answerPipBudgetTrial("What if it’s $110?",opts,inclusion.budgetContext);
  assert.equal(revised.title,"$18.00 left after the purchase · Eating out");
  assert.equal(household.transactions.some(t=>t.amount===110 && t.linkedExpenseId==="demo-eating" && t.date===today),false);
  assert.equal(answerPipBudgetTrial("What if it’s $110?",opts),null);
  assert.match(answerPipBudgetTrial("What if it’s $200?",opts,revised.budgetContext).title,/\$72.00 over budget/);
  assert.match(answerPipBudgetTrial("Can I spend $90 on dinner this weekend?",{ ...opts,today:"2026-12-31" }).title,/Which month/);
  assert.match(answerPipBudgetTrial("Does that include Friday’s takeaway?",{ ...opts,today:"2026-12-01" },first.budgetContext).title,/outside/);
  assert.match(answerPipBudgetTrial("Can I spend $90 on dinner this month?",{
    ...opts,lines:[...opts.lines,{id:"trial-dining",what:"Restaurants",amount:200,freq:"Monthly"}]
  }).title,/Which budget line/);
});

test("Pip routes shorthand to the intended calculation before falling back to the classifier",()=>{
  const household = {...options.household,
    accounts:[{id:"debit",name:"Example Debit",type:"everyday"}],
    incomeLog:[{date:"2026-11-04",what:"Sample pay",amount:600,account:"Example Debit"}]};
  const opts = {...options,household};
  const pairs = [
    ["How much breathing space is in the Groceries plan this month?", "How much is left for Groceries this month?"],
    ["How much money hit Example Debit this week?", "How much income did I receive in Example Debit this week?"],
    ["How much pay made it in yesterday?", "How much income did I receive yesterday?"],
    ["What are my heaviest purchases this month?", "What were my biggest purchases this month?"],
    ["What was the mix of expenses last month?", "Where did my money go last month?"],
    ["What's the month to month gap in spending on Groceries?", "How did spending change on Groceries this month?"],
  ];
  for(const [phrase,explicit] of pairs){
    assert.deepEqual(answerPipQuestion(phrase,opts),{answer:ask(explicit,null,opts),interpreted:""},phrase);
  }
});

test("Pip's local classifier grounds names and dates in the question and keeps source links and follow-ups",()=>{
  const merchant = "Fern Grocer";
  const other = "Paper Boat Café";
  const household = {...options.household, transactions:[
    {date:"2026-11-03",what:merchant,amount:42},
    {date:"2026-10-03",what:merchant,amount:17},
    {date:"2026-11-04",what:other,amount:12}
  ]};
  const opts = {...options,household};
  const cases = [
    ["What did I shell out over at Fern Grocer?", "$42.00 spent · Fern Grocer"],
    ["How much went to Paper Boat Cafe this week?", "$12.00 spent · Paper Boat Café"],
    ["Is there headroom in Groceries?", "$300.00 left · Groceries"],
    ["What's my spare allowance for Coffee and cafes in October?", "$100.00 left · Coffee and cafés"]
  ];
  for(const [phrase,title] of cases){
    const result = answerPipQuestion(phrase,opts);
    assert.ok(result.interpreted,phrase);
    assert.equal(result.answer.title,title,phrase);
    assert.deepEqual(result.answer,ask(result.interpreted,null,opts),phrase);
  }
  const first = answerPipQuestion(cases[0][0],opts).answer;
  assert.equal(first.source.text,"fern grocer");
  assert.equal(answerPipQuestion("What about last month?",opts,first.context).answer.title,"$17.00 spent · Fern Grocer");

  for(const phrase of [
    "What did I shell out over at Unknown Shop?",
    "How much went to Paper Boat Café or Fern Grocer?",
    "What did I shell out over at Fern Grocer the week before Christmas?",
    "What did I shell out over at Fern Grocer on 2026-02-30?",
    "When was the first time I visited Fern Grocer?",
    "What did I order at Fern Grocer?",
    "What did I shell out online at Fern Grocer?",
    "How much will go to Paper Boat Café next month?",
    "Is there headroom in Eating out and Groceries?",
    "What was my room allowance on the trip?",
    "Is there headroom in an unknown budget line?",
    "How much money went to Fern Grocer last Tuesday?",
    "What did I shell out over at Fern Grocer since last payday?",
    "How much was Example Debit last Tuesday?",
    "How much did I spend at Fern Grocer on Monday?",
    "How much did I spend at Fern Grocer on 12?",
    "How much did I spend at Fern Grocer next 12 days?",
    "Book a dentist and pay the invoice",
    "How much was spent at Fern Grocer and Paper Boat Café this month?"
  ]){
    const result = answerPipQuestion(phrase,opts);
    assert.equal(result.interpreted,"",phrase);
    assert.equal(result.answer.source,null,phrase);
  }
  for(const phrase of [
    "What did I shell out over at Fern Grocer the week before Christmas?",
    "When was the first time I visited Fern Grocer?",
    "Book a dentist and pay the invoice"
  ]) assert.ok(!answerPipQuestion(phrase,opts).answer.canInterpret,phrase);
});
