import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerMoneyQuestion, answerPipBudgetTrial, answerPipCommand, answerPipQuestion, cardSpendingSinceRepayment, groundPipInterpretation } from "../src/calc/moneyquestions.js";
import { demoHousehold } from "../src/calc/demo.js";
import { periodsOf, lastPayDate } from "../src/calc/ledger.js";
import { rolledBalances } from "../src/calc/accounts.js";
import { filterEntries } from "../src/calc/cashflowlist.js";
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

test("Kit can greet, describe its commands and offer the source from the last answer",()=>{
  const source = {kind:"transactions",from:"2026-11-01",to:"2026-11-05"};
  assert.match(pipConversationReply("Hi, Kit!").detail,/mind/);
  assert.equal(pipConversationReply("Thanks for that").detail,"Anytime.");
  assert.equal(pipConversationReply("What can you help me with?").commands,true);
  assert.match(pipConversationReply("So, what can you do?").detail,/spending, budgets, bills/);
  assert.equal(pipConversationReply("So what can you do?").commands,true);
  for(const question of ["Who are you?","Who is Kit?","Who is Pip?"]){
    assert.match(pipConversationReply(question).detail,/I’m Kit, your Wealth Planner assistant/);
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

test("compares the same days and uses the monthly budget treatment for Lifestyle",t=>{
  t.mock.timers.enable({ apis:["Date"], now:new Date(2026,11,12,12) });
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

test("bills due this week on a Sunday cover the coming week",t=>{
  t.mock.timers.enable({ apis:["Date"], now:new Date(2026,11,12,12) });
  // On a Sunday the week remainder is 0, which used to collapse the window
  // to today alone; the sample household has Electricity due 9 Dec and Rent
  // due 10 Dec. Monday to Saturday still run to Sunday.
  const sunday = demoHousehold("2026-12-06");
  const sundayOpts = { household:sunday, lines:[...sunday.shared,...sunday.home["Renting"]], today:"2026-12-06", baseMonth:"2026-12", monthlyOf:line=>line.amount };
  const week = ask("What bills are due this week?",null,sundayOpts);
  assert.equal(week.title,"$785.00 across 2 bills");
  assert.match(week.detail,/from 6 Dec to 13 Dec 2026/);
  assert.deepEqual(week.rows,[
    {label:"Electricity · 9 Dec 2026",value:"$165.00"},
    {label:"Rent · 10 Dec 2026",value:"$620.00"}
  ]);
  const monday = demoHousehold("2026-12-07");
  const mondayOpts = { household:monday, lines:[...monday.shared,...monday.home["Renting"]], today:"2026-12-07", baseMonth:"2026-12", monthlyOf:line=>line.amount };
  const fromMonday = ask("What bills are due this week?",null,mondayOpts);
  assert.equal(fromMonday.title,"$785.00 across 2 bills");
  assert.match(fromMonday.detail,/from 7 Dec to 13 Dec 2026/);
  const saturday = demoHousehold("2026-12-05");
  const saturdayOpts = { household:saturday, lines:[...saturday.shared,...saturday.home["Renting"]], today:"2026-12-05", baseMonth:"2026-12", monthlyOf:line=>line.amount };
  const weekend = ask("What bills are due this week?",null,saturdayOpts);
  assert.equal(weekend.title,"$2,564.03 across 1 bill");
  assert.match(weekend.detail,/from 5 Dec to 6 Dec 2026/);
  assert.deepEqual(weekend.rows,[{label:"Credit Card payment · 5 Dec 2026",value:"$2,564.03"}]);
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
  assert.equal(merchant.source.merchant,"Example Café");
  assert.equal(merchant.source.from,"2026-11-02");
  assert.equal(merchant.source.to,"2026-11-05");
  assert.equal(ask("Groceries last month?").title,"$50.00 spent · Groceries");
  assert.equal(ask("How much did I spend today?").source.from,"2026-11-05");
  assert.equal(ask("Spent from 2026-11-02 to 2026-11-04?",null,opts).title,"$190.00 spent");
  assert.equal(ask("How much have I spent in the past 2 days?",null,opts).title,"$20.00 spent");
  assert.equal(ask("How much did I spend at Example Cafe in the last 30 days?",null,opts).title,"$20.00 spent · Example Café");
  assert.equal(ask("How much did I spend at Example Cafe during this month?",null,opts).source.merchant,"Example Café");
  assert.equal(ask("How much did I spend on 2026-02-30?").source,null);
  assert.equal(ask("What about last week?",merchant.context,opts).source.merchant,"Example Café");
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

test("the Kit trial carries the budget and transaction source through a purchase comparison",()=>{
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

test("Kit routes shorthand to the intended calculation before falling back to the classifier",()=>{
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

test("Kit's local classifier grounds names and dates in the question and keeps source links and follow-ups",()=>{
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
  assert.equal(first.source.merchant,"Fern Grocer");
  assert.equal(answerPipQuestion("What about last month?",opts,first.context).answer.title,"$17.00 spent · Fern Grocer");
  // "Went to" names an unrecorded shop the same way "spend at" does: a
  // direct answer, not a fallback.
  const unknown = answerPipQuestion("How much went to Unknown Shop this week?",opts).answer;
  assert.equal(unknown.title,"No spending logged · Unknown Shop");
  assert.equal(unknown.source.kind,"transactions");

  for(const phrase of [
    "How much went to Paper Boat Café or Fern Grocer?",
    "What did I shell out over at Fern Grocer the week before Christmas?",
    "What did I shell out over at Fern Grocer on 2026-02-30?",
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
    "Book a dentist and pay the invoice"
  ]) assert.ok(!answerPipQuestion(phrase,opts).answer.canInterpret,phrase);
});

test("Kit asks which Monday, then answers the original merchant and keeps the original source",()=>{
  const opts = {...options,household:{...options.household,transactions:[
    {what:"Fern Grocer",date:"2026-11-02",amount:42},
    {what:"Fern Grocer",date:"2026-11-03",amount:20},
    {what:"Fern Grocer",date:"2026-10-26",amount:17}
  ]}};
  const first = answerPipQuestion("What did I shell out over at Fern Grocer on Monday?",opts).answer;
  assert.equal(first.title,"Which Monday?");
  assert.equal(first.source,null);
  assert.match(first.detail,/2026-11-02/);
  for(const response of ["2026-11-03","last Tuesday","last week","on 12"]){
    const retry = answerPipQuestion(response,opts,null,first.clarification).answer;
    assert.equal(retry.title,"Which Monday?",response);
    assert.equal(retry.source,null,response);
  }
  const older = answerPipQuestion("2026-10-26",opts,null,first.clarification).answer;
  assert.equal(older.title,"$17.00 spent · Fern Grocer");
  assert.equal(older.source.from,"2026-10-26");
  assert.equal(older.source.merchant,"Fern Grocer");
  const month = answerPipQuestion("What about this month?",opts,older.context).answer;
  assert.equal(month.title,"$62.00 spent · Fern Grocer");

  const clarifiesAgain = answerPipQuestion("What about Monday?",opts,month.context).answer;
  assert.equal(clarifiesAgain.title,"Which Monday?");
  const resolved = answerPipQuestion("last Monday",opts,month.context,clarifiesAgain.clarification).answer;
  assert.equal(resolved.title,"$42.00 spent · Fern Grocer");
  assert.equal(ask("How much did I spend at Fern Grocer last Monday?",null,opts).title,resolved.title);
  // "When did I last visit" answers from the ledger: the most recent visit,
  // restricted to Mondays when the question says so.
  const lastMonday = answerPipQuestion("When did I last visit Fern Grocer on Monday?",opts).answer;
  assert.equal(lastMonday.title,"Last visit · 2 Nov 2026 · Fern Grocer");
  assert.equal(lastMonday.detail,"Most recent Fern Grocer purchase: $42.00.");
  assert.equal(lastMonday.source.from,"2026-11-02");
  assert.equal(lastMonday.source.to,"2026-11-02");
  assert.equal(lastMonday.source.merchant,"Fern Grocer");
  assert.equal(lastMonday.clarification,undefined);
  const lastVisit = answerPipQuestion("When did I last visit Fern Grocer?",opts).answer;
  assert.equal(lastVisit.title,"Last visit · 3 Nov 2026 · Fern Grocer");
  assert.equal(lastVisit.detail,"Most recent Fern Grocer purchase: $20.00.");
  // "When was the first time" is the same question at the other end of the
  // ledger — the earliest visit, restricted to Mondays when asked.
  const firstVisit = answerPipQuestion("When was the first time I visited Fern Grocer?",opts).answer;
  assert.equal(firstVisit.title,"First visit · 26 Oct 2026 · Fern Grocer");
  assert.equal(firstVisit.detail,"First Fern Grocer purchase: $17.00.");
  assert.equal(firstVisit.source.from,"2026-10-26");
  assert.equal(firstVisit.source.to,"2026-10-26");
  assert.equal(firstVisit.source.merchant,"Fern Grocer");
  assert.equal(firstVisit.clarification,undefined);
  const firstMonday = answerPipQuestion("When was the first time I visited Fern Grocer on Monday?",opts).answer;
  assert.equal(firstMonday.title,"First visit · 26 Oct 2026 · Fern Grocer");
  assert.equal(firstMonday.detail,"First Fern Grocer purchase: $17.00.");
  // Two days at once answer for that range — the most recent Monday and Tuesday.
  const twoDays = answerPipQuestion("How much did I spend at Fern Grocer on Monday and Tuesday?",opts).answer;
  assert.equal(twoDays.title,"$62.00 spent · Fern Grocer");
  assert.equal(twoDays.source.from,"2026-11-02");
  assert.equal(twoDays.source.to,"2026-11-03");
  assert.equal(twoDays.clarification,undefined);
  for(const question of ["How much did I spend at Fern Grocer except on Monday?",
    "How much did I spend at Fern Grocer except last Monday?"]){
    const answer = answerPipQuestion(question,opts).answer;
    assert.equal(answer.source,null,question);
    assert.equal(answer.clarification,undefined,question);
  }
  assert.equal(answerPipQuestion("How much is left for Groceries?",opts,null,first.clarification).answer.source.kind,"budget");
  const command = readPipCommand("/spending at Fern Grocer on Monday");
  assert.equal(answerPipCommand(command.command,command.args,opts,null).title,"Which Monday?");
});

test("Kit answers 'when did I last visit' and 'when was the first time', two days at once, and a merchant label never carries the question's punctuation",()=>{
  const today = "2026-12-06";
  const household = demoHousehold(today);
  const categories = [...new Set(household.shared.map(line=>line.category))];
  const opts = { household, lines:household.shared, categories, today, baseMonth:"2026-12" };
  // The label is the shop's name as typed — the "?" the question ends with
  // never survives into it, and neither does a "." or a ",".
  assert.equal(answerPipQuestion("How much did I spend at Glimmerway?",opts).answer.title,"No spending logged · Glimmerway");
  assert.equal(answerPipQuestion("How much went to Unknown Shop?",opts).answer.title,"No spending logged · Unknown Shop");
  assert.equal(answerPipQuestion("How much did I spend at Paper Boat Cafe.",opts).answer.title,"No spending logged · Paper Boat Cafe");
  assert.equal(answerPipQuestion("How much did I spend at Glimmerway, please?",opts).answer.title,"No spending logged · Glimmerway");
  // The last visit is the most recent matching transaction.
  const lastVisit = answerPipQuestion("When did I last visit Fern Grocer?",opts).answer;
  assert.equal(lastVisit.title,"Last visit · 10 Nov 2026 · Fern Grocer");
  assert.equal(lastVisit.detail,"Most recent Fern Grocer purchase: $277.33.");
  assert.equal(lastVisit.source.from,"2026-11-10");
  assert.equal(lastVisit.source.to,"2026-11-10");
  assert.equal(lastVisit.source.merchant,"Fern Grocer");
  // Every Fern Grocer visit in the demo household is on a Tuesday, so a
  // Monday visit says so plainly instead of falling back.
  const lastMonday = answerPipQuestion("When did I last visit Fern Grocer on Monday?",opts).answer;
  assert.equal(lastMonday.title,"No spending logged · Fern Grocer");
  assert.match(lastMonday.detail,/No Fern Grocer purchases on a Monday/);
  assert.equal(lastMonday.source.merchant,"Fern Grocer");
  // A shop with no rows says so, as typed; a budget line answers the same way.
  assert.equal(answerPipQuestion("When did I last visit Paper Boat Cafe?",opts).answer.title,"No spending logged · Paper Boat Cafe");
  assert.equal(answerPipQuestion("When did I last visit Groceries?",opts).answer.title,"Last visit · 1 Dec 2026 · Groceries");
  assert.equal(answerPipQuestion("When did I last eat at Fern Café?",opts).answer.title,"Last visit · 21 Oct 2026 · Fern Café");
  // Two days at once answer for the most recent Monday and Tuesday.
  const twoDays = answerPipQuestion("How much did I spend on Groceries on Monday and Tuesday?",opts).answer;
  assert.equal(twoDays.title,"$311.01 spent · Groceries");
  assert.equal(twoDays.source.from,"2026-11-30");
  assert.equal(twoDays.source.to,"2026-12-01");
  const fernTwoDays = answerPipQuestion("How much did I spend at Fern Grocer on Monday and Tuesday?",opts).answer;
  assert.equal(fernTwoDays.title,"No spending logged · Fern Grocer");
  assert.equal(fernTwoDays.source.from,"2026-11-30");
  assert.equal(fernTwoDays.source.to,"2026-12-01");
  // "When was the first time" is the same question at the other end of the
  // ledger — the earliest matching transaction, in the same voice.
  const firstVisit = answerPipQuestion("When was the first time I visited Fern Grocer?",opts).answer;
  assert.equal(firstVisit.title,"First visit · 29 Jul 2025 · Fern Grocer");
  assert.equal(firstVisit.detail,"First Fern Grocer purchase: $239.01.");
  assert.equal(firstVisit.source.from,"2025-07-29");
  assert.equal(firstVisit.source.to,"2025-07-29");
  assert.equal(firstVisit.source.merchant,"Fern Grocer");
  assert.equal(firstVisit.clarification,undefined);
  for(const question of [
    "When did I first visit Fern Grocer?",
    "When did I first go to Fern Grocer?",
    "When did I first shop at Fern Grocer?",
    "When was the first time we visited Fern Grocer?"
  ]) assert.equal(answerPipQuestion(question,opts).answer.title,"First visit · 29 Jul 2025 · Fern Grocer",question);
  // Every Fern Grocer visit is on a Tuesday, so a first visit on a Monday
  // says so plainly instead of falling back.
  const firstMonday = answerPipQuestion("When was the first time I visited Fern Grocer on Monday?",opts).answer;
  assert.equal(firstMonday.title,"No spending logged · Fern Grocer");
  assert.match(firstMonday.detail,/No Fern Grocer purchases on a Monday/);
  assert.equal(firstMonday.source.merchant,"Fern Grocer");
  // A shop with no rows says so, as typed; a budget line answers the same way.
  assert.equal(answerPipQuestion("When did I first visit Paper Boat Cafe?",opts).answer.title,"No spending logged · Paper Boat Cafe");
  assert.equal(answerPipQuestion("When did I first visit Groceries?",opts).answer.title,"First visit · 1 Jul 2025 · Groceries");
  assert.equal(answerPipQuestion("When did I first eat at Fern Café?",opts).answer.title,"First visit · 30 Jul 2025 · Fern Café");
});

test("Kit resolves written and bare days when answering the general date prompt",()=>{
  const opts = {...options,household:{...options.household,transactions:[
    {what:"Fern Grocer",date:"2026-11-02",amount:20},
    {what:"Fern Grocer",date:"2026-11-12",amount:42},
    {what:"Fern Grocer",date:"2026-12-02",amount:15}
  ]},today:"2026-12-06",baseMonth:"2026-12"};
  const prompted = answerPipQuestion("What did I spend at Fern Grocer on 12?",opts).answer;
  assert.equal(prompted.title,"Which dates should I use?");
  assert.equal(prompted.clarification?.kind,"date");
  assert.ok(prompted.clarification?.weekday == null);
  assert.equal(prompted.source,null);
  // A written day means the most recent date with that day number, so
  // "12 December" on 6 Dec rolls back a year; a bare day is the most recent 12th.
  const cases = [
    ["12 December","No spending logged · Fern Grocer","2025-12-12","2025-12-12"],
    ["the 12th","$42.00 spent · Fern Grocer","2026-11-12","2026-11-12"],
    ["12","$42.00 spent · Fern Grocer","2026-11-12","2026-11-12"],
    ["12 November 2026","$42.00 spent · Fern Grocer","2026-11-12","2026-11-12"]
  ];
  for(const [reply,title,from,to] of cases){
    const completed = answerPipQuestion(reply,opts,null,prompted.clarification).answer;
    assert.equal(completed.title,title,reply);
    assert.equal(completed.source.from,from,reply);
    assert.equal(completed.source.to,to,reply);
  }
  // A future date is refused plainly instead of silently re-asking, with
  // the prompt kept open so the original question can still be finished.
  for(const reply of ["12 December 2026","2026-12-12"]){
    const refused = answerPipQuestion(reply,opts,null,prompted.clarification).answer;
    assert.equal(refused.title,"That date hasn’t happened yet",reply);
    assert.equal(refused.clarification?.kind,"date",reply);
    const finished = answerPipQuestion("12 November 2026",opts,null,refused.clarification).answer;
    assert.equal(finished.title,"$42.00 spent · Fern Grocer",reply);
  }
  const futureMonth = answerPipQuestion("January 2027",opts,null,prompted.clarification).answer;
  assert.equal(futureMonth.title,"That month hasn’t started");
  assert.equal(futureMonth.clarification?.kind,"date");
  // An unrecorded merchant gets the same resumable prompt.
  const glimmer = answerPipQuestion("What did I spend at Glimmer Café on 12?",opts).answer;
  assert.equal(glimmer.title,"Which dates should I use?");
  assert.equal(glimmer.clarification?.kind,"date");
  const glimmerDone = answerPipQuestion("the 12th",opts,null,glimmer.clarification).answer;
  assert.equal(glimmerDone.title,"No spending logged · Glimmer Café");
  assert.equal(glimmerDone.source.from,"2026-11-12");
  // The weekday prompt still re-asks instead of guessing a 12th.
  const monday = answerPipQuestion("What did I shell out over at Fern Grocer on Monday?",opts).answer;
  assert.equal(monday.title,"Which Monday?");
  for(const reply of ["12 December","the 12th","on 12"]){
    assert.equal(answerPipQuestion(reply,opts,null,monday.clarification).answer.title,"Which Monday?",reply);
  }
});

test("Kit reads a date written without a year instead of inventing a shop from it",()=>{
  const today = "2026-12-06";
  const household = demoHousehold(today,{pipTrial:true});
  const categories = [...new Set(household.shared.map(line=>line.category))];
  const opts = { household, lines:household.shared, categories, today, baseMonth:"2026-12",
    yearWindow:{start:"2026-07-01",end:"2027-06-30"} };
  const ask = question=>answerPipQuestion(question,opts).answer;
  // "The 10th" is the most recent 10th; a date never becomes part of the shop name.
  const tenth = ask("How much did I spend at Fern Grocer on the 10th?");
  assert.equal(tenth.title,"$277.33 spent · Fern Grocer");
  assert.equal(tenth.source.from,"2026-11-10");
  assert.equal(tenth.source.to,"2026-11-10");
  assert.equal(tenth.source.merchant,"Fern Grocer");
  assert.equal(ask("How much did I spend at Fern Grocer on the 10th of November?").title,"$277.33 spent · Fern Grocer");
  // A month-first date rolls back a year when it hasn't happened yet.
  const december = ask("How much did I spend at Fern Grocer on December 12?");
  assert.equal(december.title,"No spending logged · Fern Grocer");
  assert.equal(december.source.from,"2025-12-12");
  assert.equal(december.source.to,"2025-12-12");
  // The same date on a budget line answers for that day, not the whole month.
  const line = ask("How much did I spend on Groceries on the 12th?");
  assert.equal(line.title,"No spending logged · Groceries");
  assert.equal(line.source.from,"2026-11-12");
  assert.equal(line.source.to,"2026-11-12");
  // Every written form of the 2nd of December reads as 2 Dec 2026.
  for(const question of [
    "How much did I spend on groceries on December 2nd?",
    "How much did I spend on groceries on 2nd December?",
    "How much did I spend on groceries on 2nd of December?"
  ]){
    const answer = ask(question);
    assert.equal(answer.title,"No spending logged · Groceries",question);
    assert.equal(answer.source.from,"2026-12-02",question);
    assert.equal(answer.source.to,"2026-12-02",question);
  }
  // An impossible day prompts instead of inventing a shop.
  const impossible = ask("How much did I spend at Fern Grocer on the 32nd?");
  assert.equal(impossible.title,"Which dates should I use?");
  assert.equal(impossible.source,null);
  // A bare number with only "on" still prompts, as before — it is not read as a day.
  for(const question of [
    "How much did I spend at Fern Grocer on 12?",
    "How much did I spend at Fern Grocer on 10 November?"
  ]){
    const answer = ask(question);
    assert.equal(answer.title,"Which dates should I use?",question);
    assert.equal(answer.source,null,question);
  }
});

test("Kit answers a named period instead of returning the current month's total for it",()=>{
  const today = "2026-12-06";
  const household = demoHousehold(today,{pipTrial:true});
  const categories = [...new Set(household.shared.map(line=>line.category))];
  const opts = { household, lines:household.shared, categories, today, baseMonth:"2026-12",
    yearWindow:{start:"2026-07-01",end:"2027-06-30"} };
  const ask = question=>answerPipQuestion(question,opts).answer;
  // A bare year is the whole calendar year.
  const year = ask("How much did I spend on groceries in 2025?");
  assert.equal(year.title,"$6,951.95 spent · Groceries");
  assert.equal(year.source.from,"2025-01-01");
  assert.equal(year.source.to,"2025-12-31");
  assert.equal(ask("How much did I spend in 2025?").title,"$39,018.90 spent");
  // "Financial year" is the household year Kit already uses for "this year".
  const financial = ask("How much did I spend this financial year?");
  assert.equal(financial.title,"$32,732.79 spent");
  assert.equal(financial.source.from,"2026-07-01");
  assert.equal(financial.source.to,"2026-12-06");
  assert.equal(ask("How much did I spend this year?").title,"$32,732.79 spent");
  const lastFinancial = ask("How much did I spend last financial year?");
  assert.equal(lastFinancial.title,"$75,094.10 spent");
  assert.equal(lastFinancial.source.from,"2025-07-01");
  assert.equal(lastFinancial.source.to,"2026-06-30");
  // A quarter is the calendar quarter, cut at today.
  const quarter = ask("How much did I spend this quarter?");
  assert.equal(quarter.title,"$13,142.76 spent");
  assert.equal(quarter.source.from,"2026-10-01");
  assert.equal(quarter.source.to,"2026-12-06");
  const lastQuarter = ask("How much did I spend last quarter?");
  assert.equal(lastQuarter.title,"$19,590.03 spent");
  assert.equal(lastQuarter.source.from,"2026-07-01");
  assert.equal(lastQuarter.source.to,"2026-09-30");
  // Two months name one range, not the first month alone.
  const twoMonths = ask("How much did I spend in November and December?");
  assert.equal(twoMonths.title,"$7,056.97 spent");
  assert.equal(twoMonths.source.from,"2026-11-01");
  assert.equal(twoMonths.source.to,"2026-12-06");
  const twoMonthsLine = ask("How much did I spend on groceries in November and December?");
  assert.equal(twoMonthsLine.title,"$1,355.86 spent · Groceries");
  assert.equal(twoMonthsLine.source.from,"2026-11-01");
  assert.equal(twoMonthsLine.source.to,"2026-12-06");
  const twoMonthsYear = ask("How much did I spend on groceries in November and December 2025?");
  assert.equal(twoMonthsYear.title,"$2,293.86 spent · Groceries");
  assert.equal(twoMonthsYear.source.from,"2025-11-01");
  assert.equal(twoMonthsYear.source.to,"2025-12-31");
  // A comma date is read as written, not as the whole month.
  const comma = ask("How much did I spend on groceries on December 6, 2026?");
  assert.equal(comma.title,"No spending logged · Groceries");
  assert.equal(comma.source.from,"2026-12-06");
  assert.equal(comma.source.to,"2026-12-06");
  // What the parser still can't read is refused instead of answered with December's total.
  const since = ask("How much did I spend on groceries since 2025?");
  assert.equal(since.title,"Can you restate the date range?");
  assert.equal(since.source,null);
});

test("Kit answers a 'went to' shop and two budget lines at once",()=>{
  const today = "2026-12-06";
  const household = demoHousehold(today);
  const categories = [...new Set(household.shared.map(line=>line.category))];
  const opts = { household, lines:household.shared, categories, today, baseMonth:"2026-12" };
  // "Went to" names an unrecorded shop the same way "spend at" does.
  assert.equal(answerPipQuestion("How much went to Paper Boat Cafe this week?",opts).answer.title,"No spending logged · Paper Boat Cafe");
  // A recorded shop still answers through the classifier rewrite.
  const recorded = answerPipQuestion("How much went to Fern Grocer this week?",opts);
  assert.ok(recorded.interpreted);
  assert.equal(recorded.answer.title,"No spending logged · Fern Grocer");
  // A line name after "went to" stays the line — and still falls back, as before.
  assert.equal(answerPipQuestion("How much went to Groceries this week?",opts).answer.title,"Try a question about your money");
  // Two budget lines at once ask which one, then finish the headroom question.
  const two = answerPipQuestion("Is there headroom in Eating out and Groceries?",opts).answer;
  assert.equal(two.title,"Which one did you mean?");
  assert.equal(two.detail,"I found Eating out and Groceries. Reply with one of those names.");
  assert.equal(two.clarification?.kind,"scope");
  assert.equal(answerPipQuestion("Groceries",opts,null,two.clarification).answer.title,"$815.66 left · Groceries");
  assert.equal(answerPipQuestion("Eating out",opts,null,two.clarification).answer.title,"$137.22 left · Eating out");
  // The same choice works for a spending question about two lines.
  const spent = answerPipQuestion("How much did I spend on Eating out and Groceries this month?",opts).answer;
  assert.equal(spent.title,"Which one did you mean?");
  assert.equal(answerPipQuestion("Groceries",opts,null,spent.clarification).answer.title,"$311.01 spent · Groceries");
});

test("Kit carries a merchant and its dates through account filters, account choices and clearing a filter",()=>{
  const accounts = [{id:"a",name:"Example Credit",type:"credit"},{id:"b",name:"Example Debit",type:"everyday"}];
  const household = {...options.household,accounts,transactions:[
    {what:"Fern Grocer",date:"2026-11-02",amount:30,account:"Example Credit"},
    {what:"Fern Grocer",date:"2026-11-03",amount:19,account:"Example Debit"},
    {what:"Fern Grocer",date:"2026-10-03",amount:25,account:"Example Credit"},
    {what:"Fern Grocer",date:"2026-10-03",amount:12,account:"Example Debit"},
    {what:"Paper Boat Café",date:"2026-11-02",amount:10,account:"Example Credit"}
  ]};
  const opts = {...options,household};
  const first = answerPipQuestion("How much did I spend at Fern Grocer last month?",opts).answer;
  const second = answerPipQuestion("What about this month?",opts,first.context).answer;
  const card = answerPipQuestion("Only on the credit card",opts,second.context).answer;
  assert.equal(card.title,"$30.00 spent · Fern Grocer · Example Credit");
  assert.equal(card.source.account,"Example Credit");
  assert.equal(card.source.from,"2026-11-01");
  assert.equal(card.source.merchant,"Fern Grocer");
  const priorMonth = answerPipQuestion("Last month?",opts,card.context).answer;
  assert.equal(priorMonth.title,"$25.00 spent · Fern Grocer · Example Credit");
  assert.equal(answerPipQuestion("And all accounts?",opts,priorMonth.context).answer.title,"$37.00 spent · Fern Grocer");

  const multiple = {...opts,household:{...household,accounts:[...accounts,{id:"c",name:"Travel Card",type:"credit"}]}};
  const clarify = answerPipQuestion("Only on the credit card last month",multiple,second.context).answer;
  assert.equal(clarify.title,"Which account should I use?");
  assert.match(clarify.detail,/Travel Card/);
  assert.equal(clarify.source,null);
  const retry = answerPipQuestion("Missing Card",multiple,second.context,clarify.clarification).answer;
  assert.equal(retry.title,"Which account should I use?");
  const pick = answerPipQuestion("Example Credit",multiple,second.context,clarify.clarification).answer;
  assert.deepEqual(pick.source,priorMonth.source);
  const all = answerPipQuestion("All accounts",multiple,second.context,clarify.clarification).answer;
  assert.equal(all.title,"$37.00 spent · Fern Grocer");
  assert.equal(answerPipQuestion("How much is left for Groceries?",multiple,second.context,clarify.clarification).answer.source.kind,"budget");
  assert.equal(answerPipQuestion("Only on the credit card",multiple).answer.source,null);
  const needDate = answerPipQuestion("Only on the credit card on Monday",multiple,second.context).answer;
  assert.equal(needDate.title,"Which Monday?");
  const needAccount = answerPipQuestion("last Monday",multiple,second.context,needDate.clarification).answer;
  assert.equal(needAccount.title,"Which account should I use?");
  const resolved = answerPipQuestion("Example Credit",multiple,second.context,needAccount.clarification).answer;
  assert.equal(resolved.title,"$30.00 spent · Fern Grocer · Example Credit");
  assert.equal(resolved.source.from,"2026-11-02");
});

test("Kit resumes a weekday clarification for a shop without recorded transactions",()=>{
  const opts = {...options,household:{...options.household,accounts:[{id:"card",name:"Example Credit",type:"credit"}]}};
  const clarification = answerPipQuestion("What did I shell out at Glimmer Café on Monday?",opts).answer;
  assert.equal(clarification.title,"Which Monday?");
  const completed = answerPipQuestion("last Monday.",opts,null,clarification.clarification).answer;
  assert.equal(completed.title,"No spending logged · Glimmer Café");
  assert.equal(completed.source.from,"2026-11-02");
  assert.equal(completed.source.to,"2026-11-02");
  assert.equal(completed.source.merchant,"glimmer cafe");
  const filtered = answerPipQuestion("Only on the credit card.",opts,completed.context).answer;
  assert.deepEqual(filtered.source,{...completed.source,account:"Example Credit"});
});

test("Kit extracts one date range, one shop and one card without broadening the source filters",()=>{
  const accounts = [{id:"card",name:"Example Credit",type:"credit"},{id:"bank",name:"Example Debit",type:"everyday"}];
  const transactions = [
    {date:"2026-11-02",what:"Fern Grocer",amount:42,account:"Example Credit"},
    {date:"2026-11-03",what:"Fern Grocer",amount:15,account:"Example Credit"},
    {date:"2026-11-03",what:"Fern Grocer",amount:77,account:"Example Debit"},
    {date:"2026-11-02",what:"Fern Grocer Express",amount:110,account:"Example Credit"},
    {date:"2026-11-04",what:"Fern Grocer",amount:99,account:"Example Credit"},
    {date:"2026-11-02",what:"Sample shop",amount:90,account:"Fern Grocer"},
    {date:"2026-10-02",what:"Fern Grocer",amount:35,account:"Example Credit"}
  ];
  const opts = {...options,household:{...options.household,accounts,transactions}};
  for(const question of [
    "How much did I spend at Fern Grocer between 2 Nov 2026 and 03/11/2026 on the credit card?",
    "How much did I spend on the credit card at Fern Grocer from 02/11/2026 to 2026-11-03?",
    "What did I shell out at Fern Grocer from 02/11/2026 to 3 November 2026 using Example Credit?"
  ]){
    const {answer} = answerPipQuestion(question,opts);
    assert.equal(answer.title,"$57.00 spent · Fern Grocer · Example Credit",question);
    assert.deepEqual(answer.source,{kind:"transactions",merchant:"Fern Grocer",account:"Example Credit",
      from:"2026-11-02",to:"2026-11-03",category:"",line:""});
    const matching = filterEntries(transactions.map(({what,...row})=>({...row,label:what,kind:"out"})),{...answer.source,direction:"out"});
    assert.deepEqual(matching.map(row=>row.amount),[42,15],question);
  }
  assert.equal(answerPipQuestion("How much did I spend at Fern Grocer last month on my credit card?",opts).answer.title,
    "$35.00 spent · Fern Grocer · Example Credit");
  // Two similar shop names ask the user to choose, then finish the question.
  const fern = answerPipQuestion("How much did I spend at Fern this month?",opts).answer;
  assert.equal(fern.title,"Which one did you mean?");
  assert.equal(fern.detail,"I found Fern Grocer and Fern Grocer Express. Reply with one of those names.");
  assert.equal(answerPipQuestion("Fern Grocer",opts,null,fern.clarification).answer.title,"$233.00 spent · Fern Grocer");
  assert.equal(answerPipQuestion("Fern Grocer Express",opts,null,fern.clarification).answer.title,"$110.00 spent · Fern Grocer Express");
  for(const question of [
    "How much did I spend at Fern Grocer on 31/11/2026?",
    "How much did I spend at Fern Grocer from 3 Nov 2026 to 2 Nov 2026?",
    "How much did I spend at Fern Grocer before 3 Nov 2026?",
    "How much did I spend at Fern Grocer on 2/11?",
    "How much did I shell out at Fern Grocer using cash?"
  ]) assert.equal(answerPipQuestion(question,opts).answer.source,null,question);

  const more = {...opts,household:{...opts.household,accounts:[...accounts,{id:"travel",name:"Travel Card",type:"credit"}]}};
  const first = answerPipQuestion("How much did I spend at Fern Grocer on 2 November 2026 on the credit card?",more).answer;
  assert.equal(first.title,"Which account should I use?");
  assert.equal(first.source,null);
  assert.equal(answerPipQuestion("Example Credit",more,null,first.clarification).answer.title,
    "$42.00 spent · Fern Grocer · Example Credit");
});

test("Kit keeps the user's dates when an optional model supplies a different period",()=>{
  const question = "What amount did my records put against Glimmer Café last month?";
  assert.equal(groundPipInterpretation(question,"How much did I spend at Glimmer Café this month?",options),
    "How much did I spend at Glimmer Café 2026-10?");
  assert.equal(groundPipInterpretation(question+" On my credit card","How much did I spend at Glimmer Café this month?",options),null);
  assert.equal(groundPipInterpretation("What amount did I use on 12/4?","How much did I spend this month?",options),null);
});

test("income language follows recorded money in, while paying a bill remains spending",()=>{
  const opts = {...options,household:{...options.household,incomeLog:[{what:"Sample pay",date:"2026-11-03",amount:220}]}};
  for(const question of ["How much did I get paid?", "How much did I earn this month?"]){
    const result = ask(question,null,opts);
    assert.equal(result.title,"$220.00 received",question);
    assert.equal(result.source.direction,"in",question);
  }
  assert.equal(ask("How much did I pay on Groceries?",null,opts).title,"$80.00 spent · Groceries");
  assert.equal(ask("How much did I earn and spend this month?",null,opts).title,"Income or spending?");
  const budget = ask("Am I spending too much?",null,opts);
  assert.equal(budget.source.kind,"budget");
  assert.ok(budget.rows.some(row=>row.label==="Planned"));
  assert.ok(budget.rows.some(row=>row.label==="Counted on the budget"));
});

test("last month is the comparison target and the current month uses the same days even on its last day",t=>{
  t.mock.timers.enable({ apis:["Date"], now:new Date(2026,11,12,12) });
  const opts = {...options,today:"2026-02-28",baseMonth:"2025-12",household:{...options.household,transactions:[
    row("food","2026-02-13",100),row("food","2026-01-18",70),row("food","2026-01-29",500),row("food","2025-11-03",180)
  ]}};
  const answer = ask("Did I spend more than last month?",null,opts);
  assert.equal(answer.title,"$30.00 more spent");
  assert.deepEqual({from:answer.source.from,to:answer.source.to},{from:"2026-02-01",to:"2026-02-28"});
  assert.match(answer.detail,/1 Jan to 28 Jan 2026/);
  assert.equal(ask("Compare spending in 2026-02 and in 2026-01",null,opts).title,"$30.00 more spent");
});

test("general date prompts accept the suggested periods and preserve the merchant and card",()=>{
  const opts = {...options,household:{...options.household,accounts:[{id:"card",name:"Example Credit",type:"credit"}],
    transactions:[{what:"Fern Grocer",date:"2026-11-04",amount:42,account:"Example Credit"},
      {what:"Fern Grocer",date:"2026-10-30",amount:35,account:"Example Credit"}]}};
  const prompt = answerPipQuestion("What did I spend at Fern Grocer on 12 using Example Credit?",opts).answer;
  assert.equal(prompt.title,"Which dates should I use?");
  for(const [question,from,to] of [
    ["yesterday","2026-11-04","2026-11-04"], ["last week","2026-10-26","2026-11-01"], ["last month","2026-10-01","2026-10-31"],
    ["November 2026","2026-11-01","2026-11-05"], ["04/11/2026","2026-11-04","2026-11-04"],
    ["from 2026-10-30 to 2026-11-04","2026-10-30","2026-11-04"]
  ]){
    const {answer} = answerPipQuestion(question,opts,null,prompt.clarification);
    assert.deepEqual([answer.source.from,answer.source.to,answer.source.merchant,answer.source.account],
      [from,to,"Fern Grocer","Example Credit"],question);
  }
  // A future date is refused plainly instead of silently re-asking, with
  // the prompt kept open so the original question can still be finished.
  const future = answerPipQuestion("12 November 2026",opts,null,prompt.clarification).answer;
  assert.equal(future.title,"That date hasn’t happened yet");
  assert.equal(future.clarification?.kind,"date");
  assert.equal(answerPipQuestion("12 November 2026",opts,null,future.clarification).answer.title,"That date hasn’t happened yet");
  assert.equal(answerPipQuestion("04/11/2026",opts,null,future.clarification).answer.source.from,"2026-11-04");
  // A bare day resolves to the most recent 12th, keeping merchant and card.
  const twelfth = answerPipQuestion("the 12th",opts,null,prompt.clarification).answer;
  assert.equal(twelfth.title,"No spending logged · Fern Grocer · Example Credit");
  assert.equal(twelfth.source.from,"2026-10-12");
  assert.equal(twelfth.source.to,"2026-10-12");
  assert.equal(answerPipQuestion("I meant yesterday.",opts,null,prompt.clarification).answer.source.from,"2026-11-04");
  assert.equal(answerPipQuestion("How much is left for Groceries?",opts,null,prompt.clarification).answer.source.kind,"budget");
  const first = answerPipQuestion("What did I spend at Fern Grocer this month?",opts).answer;
  assert.equal(answerPipQuestion("No, I meant last month.",opts,first.context).answer.title,"$35.00 spent · Fern Grocer");
  const monthly = answerPipQuestion("How much budget is left for Groceries on 12?",opts).answer;
  assert.equal(monthly.title,"Which month should I use?");
  assert.equal(answerPipQuestion("yesterday",opts,null,monthly.clarification).answer.title,monthly.title);
  assert.equal(answerPipQuestion("last month",opts,null,monthly.clarification).answer.source.month,"2026-10");

  for(const question of ["How much did I spend before last month?", "What did I spend excluding yesterday?",
    "How much did I spend at Fern Grocer after 2026-11-01?"]){
    const answer = answerPipQuestion(question,opts).answer;
    assert.equal(answer.source,null,question);
    assert.equal(answer.clarification,undefined,question);
  }
});

test("bills due this week stop on Sunday and omit bills already overdue",t=>{
  t.mock.timers.enable({ apis:["Date"], now:new Date(2026,11,12,12) });
  const opts = {...options,household:{transactions:[
    row("late","2026-10-04",50),row("due","2026-10-07",50),row("next","2026-10-09",50)
  ]},lines:[
    {...lines[3],id:"late",what:"Late bill"},
    {...lines[3],id:"due",what:"Due this week"},
    {...lines[3],id:"next",what:"Due next week"}
  ]};
  const answer = ask("What bills are due this week?",null,opts);
  assert.match(answer.detail,/5 Nov to 8 Nov 2026/);
  assert.deepEqual(answer.rows.map(row=>row.label),["Due this week · 7 Nov 2026"]);
  const slash = readPipCommand("/bills this week");
  assert.deepEqual(answerPipCommand(slash.command,slash.args,opts,null),answer);
});

test("Kit forgives typos, matches purchase names and asks when names are close",()=>{
  const today = "2026-12-06";
  const household = demoHousehold(today,{pipTrial:true});
  const categories = [...new Set(household.shared.map(line=>line.category))];
  const opts = { household, lines:household.shared, categories, today, baseMonth:"2026-12" };
  // A one-letter slip answers directly, exactly like the exact name.
  assert.equal(answerPipQuestion("how much did i spend on grocerie this month?",opts).answer.title,"$311.01 spent · Groceries");
  assert.equal(answerPipQuestion("how much did i spend on utilites this month?",opts).answer.title,"$85.00 spent · Utilities");
  // A two-letter slip is named as a suggestion, never silently guessed.
  const near = answerPipQuestion("how much did i spend on grocires this month?",opts).answer;
  assert.equal(near.title,"Which budget line or category?");
  assert.equal(near.detail,"Did you mean Groceries?");
  // A purchase name is a subject, the way a merchant already is.
  assert.equal(answerPipQuestion("what did i spend on takeaway",opts).answer.title,"$42.00 spent · Friday’s takeaway");
  assert.equal(answerPipQuestion("did i spend much on takeaway lately?",opts).answer.title,"$42.00 spent · Friday’s takeaway");
  assert.deepEqual(answerPipQuestion("what did i spend on takeaway",opts).answer.source,
    {kind:"transactions",from:"2026-12-01",to:"2026-12-06",category:"",line:"",merchant:"Friday’s takeaway"});
  // A meal word names the closest line.
  assert.equal(answerPipQuestion("what did i spend on dinner",opts).answer.detail,"Did you mean Eating out?");
  // A slipped shop name still resolves when every word of it matches the shop.
  assert.equal(answerPipQuestion("How much did I spend at Fern Groce this month?",opts).answer.title,"No spending logged · Fern Grocer");
  // An unknown shop stays unknown: a partial word match never overrides it.
  assert.equal(answerPipQuestion("What did I spend at Glimmer Café on Monday?",opts).answer.title,"Which Monday?");
  // Two equally close lines ask the user to choose, then finish the question.
  const twoLines = { household:{ transactions:[
    {date:"2026-12-02",what:"Cafe",amount:80,account:"Everyday",linkedExpenseId:"a"},
    {date:"2026-12-03",what:"Shop",amount:20,account:"Everyday",linkedExpenseId:"b"}] },
    lines:[
      {id:"a",what:"Eating out",amount:140,freq:"Monthly",category:"Eating out"},
      {id:"b",what:"Eating in",amount:90,freq:"Monthly",category:"Dining in"}],
    categories:["Eating out","Dining in"], today, baseMonth:"2026-12" };
  const close = answerPipQuestion("how much did i spend on eatin this month?",twoLines).answer;
  assert.equal(close.title,"Which one did you mean?");
  assert.equal(close.detail,"I found Eating out and Eating in. Reply with one of those names.");
  assert.equal(answerPipQuestion("Eating out",twoLines,null,close.clarification).answer.title,"$80.00 spent · Eating out");
});

test("Kit reports card spending since the last repayment from the ledger",()=>{
  const today = "2026-12-06";
  const household = demoHousehold(today,{pipTrial:true});
  const categories = [...new Set(household.shared.map(line=>line.category))];
  const opts = { household, lines:household.shared, categories, today, baseMonth:"2026-12" };
  const card = household.accounts.find(account=>account.name==="Credit Card");
  assert.deepEqual(cardSpendingSinceRepayment(card,household,today),
    {card:"Credit Card",repayment:{date:"2026-12-05",amount:2646.45},from:"2026-12-06",to:"2026-12-06",spent:230,count:1});
  // Spending since the repayment, with the repayment and the source link.
  const since = answerPipQuestion("How much have I spent on the credit card since I paid it?",opts).answer;
  assert.equal(since.title,"$230.00 spent on Credit Card since 5 Dec 2026");
  assert.deepEqual(since.rows,[{label:"Last repayment · 5 Dec 2026",value:"$2,646.45"}]);
  assert.deepEqual(since.source,{kind:"transactions",direction:"out",account:"Credit Card",from:"2026-12-06",to:"2026-12-06"});
  assert.equal(answerPipQuestion("How much did I spend on the credit card since the last repayment?",opts).answer.title,
    "$230.00 spent on Credit Card since 5 Dec 2026");
  // "How much do I owe?" never invents a figure: with no recorded balance or
  // statement it says so and answers with what the ledger does know.
  const owe = answerPipQuestion("How much do I owe on the credit card?",opts).answer;
  assert.equal(owe.title,"$230.00 spent on Credit Card since 5 Dec 2026");
  assert.match(owe.detail,/I don’t have a starting balance or statement for Credit Card, so I can’t say what you owe/);
  assert.match(owe.detail,/You paid \$2,646\.45 on 5 Dec 2026/);
  // The balance question uses the same ledger fallback: no recorded balance,
  // so it says so and shows what the card has spent since the repayment —
  // labelled as spending since repayment, never as a balance.
  const balance = answerPipQuestion("What's my credit card balance?",opts).answer;
  assert.equal(balance.title,"Credit Card balance");
  assert.equal(balance.rows[0].value,"$230.00 spent since 5 Dec 2026");
  assert.match(balance.detail,/Credit Card has no recorded balance — the figure shown is what has been spent on the card since then, not a balance/);
  const plain = demoHousehold(today);
  const plainBalance = answerPipQuestion("What's my credit card balance?",
    {household:plain,lines:plain.shared,categories:[...new Set(plain.shared.map(line=>line.category))],today,baseMonth:"2026-12"}).answer;
  assert.equal(plainBalance.rows[0].value,"$0.00 spent since 5 Dec 2026");
  // With a recorded balance the owe question uses that anchor instead.
  const anchored = {...household,
    debts:[{id:"card-debt",category:"Debt",amount:500,history:[{date:"2026-12-01",value:500}]}],
    accounts:household.accounts.map(account=>account.name==="Credit Card" ? {...account,link:"debt:card-debt"} : account)};
  const anchoredAnswer = answerPipQuestion("How much do I owe on the credit card?",{...opts,household:anchored}).answer;
  assert.equal(anchoredAnswer.title,"Credit Card balance");
  assert.match(anchoredAnswer.rows[0].value,/owed/);
  // A named card among several, and the generic name asking which card.
  const twoCards = { household:{
    accounts:[{id:"c1",name:"Everyday Card",type:"credit"},{id:"c2",name:"Travel Card",type:"credit"}],
    transactions:[
      {date:"2026-11-20",what:"Shop A",amount:100,account:"Travel Card"},
      {date:"2026-12-02",what:"Shop B",amount:60,account:"Travel Card"},
      {date:"2026-12-03",what:"Shop C",amount:25,account:"Everyday Card"}],
    transfers:[{date:"2026-12-01",amount:100,from:"Everyday Account",to:"Travel Card",what:"Card repayment"}] },
    lines:[], categories:[], today, baseMonth:"2026-12" };
  assert.equal(answerPipQuestion("How much have I spent on the Travel Card since I paid it?",twoCards).answer.title,
    "$60.00 spent on Travel Card since 1 Dec 2026");
  const generic = answerPipQuestion("How much have I spent on the credit card since I paid it?",twoCards).answer;
  assert.equal(generic.title,"Which card should I use?");
  assert.equal(generic.detail,"I found Everyday Card and Travel Card. Reply with one of those cards.");
  assert.equal(answerPipQuestion("Travel Card",twoCards,null,generic.clarification).answer.title,
    "$60.00 spent on Travel Card since 1 Dec 2026");
  // A card with no repayment on record counts from its first logged purchase, labelled as such.
  const noRepay = { household:{
    accounts:[{id:"c1",name:"Solo Card",type:"credit"}],
    transactions:[
      {date:"2026-11-10",what:"Shop",amount:80,account:"Solo Card"},
      {date:"2026-11-20",what:"Shop 2",amount:40,account:"Solo Card"}],
    transfers:[] },
    lines:[], categories:[], today, baseMonth:"2026-12" };
  assert.deepEqual(cardSpendingSinceRepayment(noRepay.household.accounts[0],noRepay.household,today),
    {card:"Solo Card",repayment:null,from:"2026-11-10",to:"2026-12-06",spent:120,count:2});
  const solo = answerPipQuestion("How much have I spent on the Solo Card since I paid it?",noRepay).answer;
  assert.equal(solo.title,"$120.00 spent on Solo Card since 10 Nov 2026");
  assert.match(solo.detail,/No repayment is recorded for Solo Card/);
  // A card with nothing logged keeps the existing no-balance answer.
  const noData = { household:{ accounts:[{id:"c1",name:"Empty Card",type:"credit"}], transactions:[], transfers:[] },
    lines:[], categories:[], today, baseMonth:"2026-12" };
  assert.equal(cardSpendingSinceRepayment(noData.household.accounts[0],noData.household,today),null);
  const empty = answerPipQuestion("How much do I owe on the Empty Card?",noData).answer;
  assert.equal(empty.title,"Empty Card balance");
  assert.equal(empty.rows[0].value,"No current balance");
});

test("Kit corrects the merchant or budget line, and says so when the correction names nothing",()=>{
  const today = "2026-12-06";
  const household = demoHousehold(today,{pipTrial:true});
  const categories = [...new Set(household.shared.map(line=>line.category))];
  const opts = { household, lines:household.shared, categories, today, baseMonth:"2026-12" };
  // A merchant correction finishes the original question with the new shop.
  const fern = answerPipQuestion("How much did I spend at Fern Grocer this month?",opts).answer;
  assert.equal(answerPipQuestion("no, I meant Fern Café",opts,fern.context).answer.title,"$230.00 spent · Fern Café");
  assert.equal(answerPipQuestion("not that, Fern Café",opts,fern.context).answer.title,"$230.00 spent · Fern Café");
  assert.equal(answerPipQuestion("not that one, Fern Café",opts,fern.context).answer.title,"$230.00 spent · Fern Café");
  assert.equal(answerPipQuestion("I meant Fern Grocer",opts,fern.context).answer.title,"No spending logged · Fern Grocer");
  // A budget-line correction, including a one-letter slip, answers the same way.
  const eating = answerPipQuestion("How much did I spend on Eating out this month?",opts).answer;
  assert.equal(answerPipQuestion("no, I meant Groceries",opts,eating.context).answer.title,"$311.01 spent · Groceries");
  assert.equal(answerPipQuestion("no, I meant grocerie",opts,eating.context).answer.title,"$311.01 spent · Groceries");
  // A correction that names nothing answerable says so instead of falling back silently.
  const groc = answerPipQuestion("How much did I spend on Groceries this month?",opts).answer;
  const unanswered = answerPipQuestion("no, I meant the thing",opts,groc.context).answer;
  assert.equal(unanswered.title,"I couldn’t work out what you meant");
  assert.match(unanswered.detail,/Fern Grocer/);
  // A plain follow-up naming another shop works the same way.
  assert.equal(answerPipQuestion("What about Fern Café",opts,fern.context).answer.title,"$230.00 spent · Fern Café");
});

test("Kit answers how the month is going from the plan, the biggest line and the bills due soon",()=>{
  const today = "2026-12-06";
  const household = demoHousehold(today,{pipTrial:true});
  const categories = [...new Set(household.shared.map(line=>line.category))];
  const lines = [...household.shared, ...household.home["Renting"], ...household.properties[0].expenses];
  const opts = { household, lines, categories, today, baseMonth:"2026-12", monthlyOf:line=>periodsOf(line.amount,line.freq).monthly };
  const summary = answerPipQuestion("How am I doing this month?",opts).answer;
  assert.equal(summary.title,"$1,638.32 spent · $4,649.18 left in the plan");
  assert.equal(summary.detail,"December 2026 so far. Biggest line: Rent $620.00. Bills due in the next 7 days: $785.00 across 2 bills.");
  assert.deepEqual(summary.rows,[
    {label:"Planned",value:"$6,287.50"},
    {label:"Spent",value:"$1,638.32"},
    {label:"Left in the plan",value:"$4,649.18"},
    {label:"Biggest line · Rent",value:"$620.00"},
    {label:"Bills due in 7 days · 2 bills",value:"$785.00"}
  ]);
  assert.deepEqual(summary.source,{kind:"budget",month:"2026-12"});
  // The obvious variants ask the same thing.
  for(const question of ["how are we doing this month?","how's my month going?","How am I doing?"]){
    assert.equal(answerPipQuestion(question,opts).answer.title,summary.title,question);
  }
  // Follow-ups work from the summary's context, like a spending answer.
  assert.equal(answerPipQuestion("and last month?",opts,summary.context).answer.title,"$5,418.65 spent");
});

test("Kit answers bills before payday now the demo household has pay days",()=>{
  const today = "2026-12-06";
  const household = demoHousehold(today,{pipTrial:true});
  const categories = [...new Set(household.shared.map(line=>line.category))];
  const lines = [...household.shared, ...household.home["Renting"], ...household.properties[0].expenses];
  const opts = { household, lines, categories, today, baseMonth:"2026-12" };
  const answer = answerPipQuestion("What bills are due before payday?",opts).answer;
  assert.equal(answer.title,"$785.00 across 2 bills");
  assert.equal(answer.detail,"In your Bills calendar before payday on 15 Dec 2026.");
  assert.deepEqual(answer.rows,[
    {label:"Electricity · 9 Dec 2026",value:"$165.00"},
    {label:"Rent · 10 Dec 2026",value:"$620.00"}
  ]);
  assert.equal(household.income.find(line=>line.id==="demo-pay-alex").payDay,15);
  assert.equal(household.income.find(line=>line.id==="demo-pay-sam").payDay,16);
});

test("Kit names a shop as typed when it has no recorded name, and keeps the refunds note out of answers",()=>{
  const today = "2026-12-06";
  const household = demoHousehold(today,{pipTrial:true});
  const categories = [...new Set(household.shared.map(line=>line.category))];
  const opts = { household, lines:household.shared, categories, today, baseMonth:"2026-12" };
  // A recorded merchant keeps its display name; an unrecorded one keeps the
  // phrase as typed instead of the lowercased question words.
  assert.equal(answerPipQuestion("How much did I spend at Fern Café in January 2025?",opts).answer.title,"No spending logged · Fern Café");
  const glimmer = answerPipQuestion("What did I spend at Glimmer Café on Monday?",opts).answer;
  assert.equal(answerPipQuestion("last Monday",opts,null,glimmer.clarification).answer.title,"No spending logged · Glimmer Café");
  // The refunds note lives in the dialog intro now, not on every answer.
  for(const question of ["How much did I spend on Groceries this month?","How much did I spend on the credit card since I paid it?",
    "Did I spend more than last month?"]){
    const answer = answerPipQuestion(question,opts).answer;
    assert.equal(answer.detail.includes("Uses logged spending after refunds"),false,question);
  }
});

// ---- Kit continued (review 2, items 297–305 / P3–P11) ----
//
// The demo household is "today" Sunday 6 Dec 2026. Ledger figures below
// were checked against the demo ledger by hand, not copied from the review:
// Groceries 23 Nov $0 + 24 Nov $255.23 (Bank St Butcher); Dec purchases
// 1–6 Dec total $1,638.32, smallest $40.51 (City Transit, 5 Dec).

const demoOpts = (today = "2026-12-06", extraLines = [])=>{
  const household = demoHousehold(today,{pipTrial:true});
  return { household, lines:[...household.shared,...extraLines], categories:[...new Set(household.shared.map(line=>line.category))],
    today, baseMonth:today.slice(0,7), monthlyOf:line=>periodsOf(Number(line.amount)||0,line.freq).monthly,
    yearWindow:{start:"2026-07-01",end:"2027-06-30"} };
};

test("P3: a weekday pair shifts into the explicit window instead of answering this week's pair",()=>{
  const opts = demoOpts();
  const lastWeek = answerMoneyQuestion("How much did I spend on Groceries on Monday and Tuesday last week?",opts);
  assert.equal(lastWeek.title,"$255.23 spent · Groceries");
  assert.equal(lastWeek.source.from,"2026-11-23");
  assert.equal(lastWeek.source.to,"2026-11-24");
  // No explicit window: the most recent pair is unchanged.
  const recent = answerMoneyQuestion("How much did I spend on Groceries on Monday and Tuesday?",opts);
  assert.equal(recent.title,"$311.01 spent · Groceries");
  assert.equal(recent.source.from,"2026-11-30");
  assert.equal(recent.source.to,"2026-12-01");
  // A pair that cannot be placed in the window refuses plainly.
  const refused = answerMoneyQuestion("How much did I spend on Groceries on Monday and Tuesday today?",opts);
  assert.equal(refused.title,"I can't combine those two yet");
  assert.match(refused.detail,/from 23 Nov to 24 Nov/);
});

test("P4: date-only snapshots exclude same-day movements regardless of when they are viewed",()=>{
  const household = (snapshotDate, txnDate)=>({
    accounts:[{id:"acct1",name:"Everyday Account",type:"everyday",link:"asset:cash1"}],
    assets:[{id:"cash1",what:"Cash",category:"Cash",amount:7000,history:[{date:snapshotDate,value:7000}]}],
    transactions:[{date:txnDate,amount:50,account:"Everyday Account",linkedExpenseId:"demo-groceries"}],
    incomeLog:[], transfers:[]
  });
  const balance = (h)=>rolledBalances(h.accounts,{household:h,today:"2026-12-06",accountOf:r=>r.account||""})[0];
  assert.deepEqual(balance(household("2026-12-06","2026-12-06")),{balance:7000,recorded:7000,date:"2026-12-06",moved:0,count:0});
  assert.deepEqual(balance(household("2026-12-05","2026-12-06")),{balance:6950,recorded:7000,date:"2026-12-05",moved:-50,count:1});
  // A snapshot from a month ago: its same-day movement may predate it, so it stays out.
  assert.deepEqual(balance(household("2026-11-05","2026-11-05")),{balance:7000,recorded:7000,date:"2026-11-05",moved:0,count:0});
});

test("P5: a past month's budget answer says plainly it is at today's plan",()=>{
  const opts = demoOpts();
  const lastMonth = answerMoneyQuestion("How much is left for Groceries last month?",opts);
  // Groceries is $260 a week, so $1,126.67 a month; November spending $1,044.85.
  assert.equal(lastMonth.title,"$81.82 left · Groceries");
  assert.match(lastMonth.detail,/Planned amounts are today's/);
  assert.match(lastMonth.detail,/November 2026 monthly plan/);
});

test("P6: income answers by source, and 'receive' is an income word in the present tense",()=>{
  const incomeTargets = [
    {key:"net:Alex",label:"Alex — take-home pay",kind:"net",monthly:7456.16,account:"Everyday Account"},
    {key:"net:Sam",label:"Sam — take-home pay",kind:"net",monthly:5819.48,account:"Everyday Account"},
    {key:"rent:demo-ip",label:"1 Example St — rent",kind:"rent",monthly:2377.70,account:"Offset"}
  ];
  const opts = demoOpts();
  opts.household = {...opts.household,incomeLog:[
    {date:"2026-11-15",amount:7456.16,what:"Alex take-home",target:"net:Alex",account:"Everyday Account"},
    {date:"2026-11-16",amount:5819.48,what:"Sam take-home",target:"net:Sam",account:"Everyday Account"},
    {date:"2026-11-20",amount:2377.70,what:"Rent received",target:"rent:demo-ip",account:"Offset"}
  ]};
  opts.incomeLabels = ()=>incomeTargets;
  const rent = answerMoneyQuestion("How much income did I receive from rent last month?",opts);
  assert.equal(rent.title,"$2,377.70 received");
  assert.deepEqual(rent.rows,[{label:"1 Example St — rent",value:"$2,377.70"}]);
  const job = answerMoneyQuestion("How much did I earn from my job last month?",opts);
  assert.equal(job.title,"$13,275.64 received");
  assert.deepEqual(job.rows.map(row=>row.label),["Alex — take-home pay","Sam — take-home pay"]);
  const unknown = answerMoneyQuestion("How much did I receive from dividends last month?",opts);
  assert.equal(unknown.title,"Which income source did you mean?");
  const follow = answerPipQuestion("And this month?",opts,rent.context).answer;
  assert.deepEqual(follow.context.incomeSourceKeys,["rent:demo-ip"]);
  const all = answerMoneyQuestion("How much did I receive last month?",opts);
  assert.equal(all.title,"$15,653.34 received");
  // "receive" in the present tense reaches the income branch — with nothing
  // logged this month it says so instead of falling back.
  assert.equal(answerMoneyQuestion("How much did I receive this month?",opts).title,"No income logged");
});

test("P7: payday and due-date questions answer from the pay schedule and the bills calendar",()=>{
  const household = demoHousehold("2026-12-06",{pipTrial:true});
  const opts = demoOpts("2026-12-06",household.home["Renting"]);
  const payday = answerMoneyQuestion("When is my next payday?",opts);
  assert.equal(payday.title,"Next payday · 15 Dec 2026");
  assert.match(payday.detail,/Alex's salary \(Employer A\) is next, paid monthly/);
  const rent = answerMoneyQuestion("When is rent due?",opts);
  assert.equal(rent.title,"Rent due · 10 Dec 2026");
  assert.equal(rent.detail,"Rent, $620.00, is due 10 Dec 2026.");
  // No pay schedule, or no such bill: a plain refusal, never a date prompt.
  const noPay = answerMoneyQuestion("When is my next payday?",{...opts,household:{...household,income:[]}});
  assert.equal(noPay.title,"There’s no scheduled payday to use");
  const noRent = answerMoneyQuestion("When is rent due?",demoOpts());
  assert.equal(noRent.title,"I couldn’t find a bill for rent");
  // lastPayDate: the most recent pay day before today, or today on payday.
  const alex = household.income.find(line=>line.id==="demo-pay-alex");
  assert.equal(lastPayDate(alex,household.transactions,"2026-12-06"),"2026-11-15");
  assert.equal(lastPayDate(alex,household.transactions,"2026-12-15"),"2026-12-15");
  assert.equal(lastPayDate(alex,household.transactions,"2026-12-14"),"2026-11-15");
});

test("P8: smallest/cheapest purchases and per-day / per-week averages never answer with the month total",()=>{
  const opts = demoOpts();
  const smallest = answerMoneyQuestion("What was my smallest purchase this month?",opts);
  assert.equal(smallest.title,"Smallest purchases");
  assert.deepEqual(smallest.rows[0],{label:"City Transit · 5 Dec 2026",value:"$40.51"});
  assert.deepEqual(smallest.rows[1],{label:"Friday’s takeaway · 4 Dec 2026",value:"$42.00"});
  const split = {date:"2026-12-05",what:"Split purchase",splitGroup:"test-smallest",account:"Everyday Account"};
  const splitOpts = {...opts,household:{...opts.household,transactions:[
    {...split,amount:5},{...split,amount:95},{date:"2026-12-05",what:"Single purchase",amount:10}
  ]}};
  const ranked = answerMoneyQuestion("What was my smallest purchase this month?",splitOpts);
  assert.deepEqual(ranked.rows.map(row=>row.value),["$10.00","$100.00"]);
  assert.equal(answerMoneyQuestion("What was my cheapest purchase this month?",opts).title,"Smallest purchases");
  // $1,638.32 over the 6 days of December so far.
  assert.equal(answerMoneyQuestion("How much did I spend each day this month?",opts).title,"$273.05 a day");
  // Groceries $311.01 over 6 days is $362.85 a week.
  assert.equal(answerMoneyQuestion("How much did I spend per week on groceries?",opts).title,"$362.85 a week · Groceries");
});

test("P9: weekends, fortnights, since-payday and last Christmas answer, and bills/balance follow-ups continue",t=>{
  t.mock.timers.enable({ apis:["Date"], now:new Date(2026,11,12,12) });
  const household = demoHousehold("2026-12-06",{pipTrial:true});
  const opts = demoOpts("2026-12-06",household.home["Renting"]);
  const weekend = answerMoneyQuestion("How much did I spend this weekend?",opts);
  assert.equal(weekend.title,"$270.51 spent");
  assert.equal(weekend.source.from,"2026-12-05");
  assert.equal(weekend.source.to,"2026-12-06");
  const fortnight = answerMoneyQuestion("How much did I spend this fortnight?",opts);
  assert.equal(fortnight.title,"$2,718.74 spent");
  assert.equal(fortnight.source.from,"2026-11-23");
  assert.equal(fortnight.source.to,"2026-12-06");
  opts.household.transactions.push({date:"2026-11-15",what:"Before the latest payday",amount:100});
  const sincePay = answerMoneyQuestion("How much did I spend since payday?",opts);
  assert.equal(sincePay.title,"$4,231.91 spent");
  assert.equal(sincePay.source.from,"2026-11-16");
  const christmas = answerMoneyQuestion("How much did I spend last Christmas?",opts);
  assert.equal(christmas.title,"$694.42 spent");
  assert.equal(christmas.source.from,"2025-12-25");
  assert.equal(christmas.source.to,"2025-12-25");
  const sinceFriday = answerMoneyQuestion("How much did I spend since last Friday?",opts);
  assert.equal(sinceFriday.title,"$377.31 spent");
  assert.equal(sinceFriday.source.from,"2026-12-04");
  // Bills use the requested calendar window and keep it on follow-up.
  const bills = answerPipQuestion("What bills are due next week?",opts).answer;
  assert.equal(bills.title,"$785.00 across 2 bills");
  assert.match(bills.detail,/from 7 Dec to 13 Dec 2026/);
  const monday = demoOpts("2026-12-07",household.home["Renting"]);
  const thisWeekend = answerPipQuestion("What bills are due this weekend?",monday).answer;
  assert.match(thisWeekend.detail,/from 12 Dec to 13 Dec 2026/);
  assert.ok(thisWeekend.rows.every(row=>!/9 Dec|10 Dec/.test(row.label)));
  const nextWeekend = answerPipQuestion("And next weekend?",monday,thisWeekend.context).answer;
  assert.match(nextWeekend.detail,/from 19 Dec to 20 Dec 2026/);
  assert.equal(bills.context.intent,"bills");
  assert.equal(answerPipQuestion("And next week?",opts,bills.context).answer.title,"$785.00 across 2 bills");
  // Balances: the follow-up reaches the balances answer again.
  const balance = answerPipQuestion("What's my total balance?",opts).answer;
  assert.equal(balance.context.intent,"balances");
  assert.equal(answerPipQuestion("And my savings?",opts,balance.context).answer.title,"Account balances");
});

test("P10: a line's planned amount, a count of purchases, and a budget trial without $",()=>{
  const household = demoHousehold("2026-12-06",{pipTrial:true});
  const opts = demoOpts("2026-12-06",household.home["Renting"]);
  // Rent is $620 a week in the demo household.
  assert.equal(answerMoneyQuestion("How much is my rent?",opts).title,"$620.00 a week · Rent");
  assert.equal(answerMoneyQuestion("What is my rent?",opts).title,"$620.00 a week · Rent");
  // No Fern Grocer purchase 1–6 Dec; two in November.
  assert.equal(answerMoneyQuestion("How many times did I shop at Fern Grocer this month?",opts).title,"No spending logged · Fern Grocer");
  const november = answerMoneyQuestion("How many times did I shop at Fern Grocer last month?",opts);
  assert.equal(november.title,"2 times · Fern Grocer");
  assert.deepEqual(november.rows,[
    {label:"Fern Grocer · 3 Nov 2026",value:"$294.31"},
    {label:"Fern Grocer · 10 Nov 2026",value:"$277.33"}
  ]);
  // "90 dollars" works like "$90", and the line-choice dead end is resumable.
  // (The trial runs in the wiring before answerPipQuestion, so it is called
  // directly here, as in the existing trial test.)
  const trial = answerPipBudgetTrial("Can I spend 90 dollars on dinner this month?",opts);
  assert.equal(trial.title,"$38.00 left after the purchase · Eating out");
  const unscoped = answerPipBudgetTrial("Can I spend $90 on food this month?",opts);
  assert.equal(unscoped.title,"Which budget line should I use?");
  assert.deepEqual(unscoped.clarification,{kind:"budgetline",amount:"90",month:"2026-12"});
  const resumed = answerPipQuestion("Eating out",opts,null,unscoped.clarification).answer;
  assert.equal(resumed.title,"$38.00 left after the purchase · Eating out");
});

test("P11: an ambiguous slash date states the day-first reading in the answer",()=>{
  const opts = demoOpts();
  const ambiguous = answerMoneyQuestion("How much did I spend on 12/6/2026?",opts);
  assert.equal(ambiguous.title,"$58.57 spent");
  assert.match(ambiguous.detail,/Dates are read day-first, so 12\/6\/2026 is 12 June 2026/);
  // An unambiguous slash date gets no note.
  const plain = answerMoneyQuestion("How much did I spend on 25/6/2026?",opts);
  assert.equal(plain.title,"$708.28 spent");
  assert.equal(plain.detail.includes("day-first"),false);
});
