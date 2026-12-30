import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../src/state.js";
import { purchaseAllocations } from "../src/calc/cashflowlist.js";
import { parseBankCsv } from "../src/calc/bank-import.js";
import { quickLogMerchantSuggestion, repeatPurchases } from "../src/components/expenses-quicklog.js";

test("a merchant suggestion follows the dated budget replacement and keeps its own category", t => {
  const keys = ["shared","home","properties","categories","importRules","transactions"];
  const previous = Object.fromEntries(keys.map(key => [key,state[key]]));
  t.after(() => Object.assign(state,previous));
  const oldLine = { id:"opal", what:"Opal", category:"Transport", endDate:"2026-12-31", budgetReplacement:"travel" };
  const newLine = { id:"travel", what:"Fuel & public transport", category:"Transport", startDate:"2027-01-01" };
  Object.assign(state,{ shared:[oldLine,newLine],home:{},properties:[],categories:["Transport","Public transport","Fuel"],
    importRules:[{ match:"opal top up", linkedExpenseId:oldLine.id, category:"Public transport" }],transactions:[] });
  assert.deepEqual(quickLogMerchantSuggestion("Opal Top Up","2026-12-20"),{ line:oldLine,category:"Public transport" });
  assert.deepEqual(quickLogMerchantSuggestion("Opal Top Up","2027-01-03"),{ line:newLine,category:"Public transport" });
  state.transactions = [{ date:"2027-01-01", amount:50, what:"Example Servo", linkedExpenseId:newLine.id, category:"Fuel" }];
  assert.deepEqual(quickLogMerchantSuggestion("Example Servo","2027-01-03"),{ line:newLine,category:"Fuel" });
  state.transactions.push({ ...state.transactions[0], category:"Transport" });
  assert.equal(quickLogMerchantSuggestion("Example Servo","2027-01-03"),null);
});

test("a split from a new purchase keeps its category overrides and matches one statement charge", () => {
  const purchase = { id:"purchase",date:"2026-12-03",what:"Example Market",amount:75,account:"Card A",accountId:"card",
    receipts:[{ id:"receipt" }] };
  const parts = [{ linkedExpenseId:"groceries", amount:60, category:"Food" },{ linkedExpenseId:"pets", amount:15, category:"Pet supplies" }];
  assert.equal(purchaseAllocations(purchase,[parts[0],{ ...parts[1], amount:14.99 }]),null);
  const allocations = purchaseAllocations(purchase,parts);
  assert.deepEqual(allocations.map(tx => [tx.amount,tx.linkedExpenseId,tx.category,tx.accountId,tx.splitGroup]),[
    [60,"groceries","Food","card","purchase"],[15,"pets","Pet supplies","card","purchase"]
  ]);
  assert.equal(allocations.filter(tx => tx.receipts?.length).length,1);
  const rows = parseBankCsv([["Date","Description","Debit"],["2026-12-04","EXAMPLE MARKET","75"]],
    { existing:allocations,account:purchase.account,reviewMatches:true }).rows;
  assert.deepEqual(rows[0].matched.parts.map(part => [part.amount,part.line,part.category]),[
    [60,"groceries","Food"],[15,"pets","Pet supplies"]
  ]);
});

test("repeat shortcuts require a consistent destination and account, including current events", t => {
  const keys=["shared","home","properties","categories","importRules","accounts","transactions","projects","trips"];
  const previous=Object.fromEntries(keys.map(key=>[key,state[key]]));
  t.after(()=>Object.assign(state,previous));
  const date="2026-12-16";
  const purchase={date,amount:45,what:"Market",linkedExpenseId:"food",account:"Card"};
  Object.assign(state,{shared:[{id:"food",what:"Groceries",category:"Food"}],home:{},properties:[],categories:["Food"],
    importRules:[],accounts:[{id:"a",name:"Card"},{id:"b",name:"Cash"}],projects:[],trips:[],transactions:[purchase]});
  assert.deepEqual(repeatPurchases(date),[]);
  state.transactions.push({...purchase,amount:68});
  assert.equal(repeatPurchases(date)[0].category,"Food");
  for(const extra of [{account:"Cash"},{splitGroup:"group"},{forProperty:"home"},{linkedExpenseId:"other"},{project:"old"}]){
    state.transactions[1]={...purchase,...extra};
    assert.deepEqual(repeatPurchases(date),[]);
  }
  const project={id:"shop",name:"Furniture",from:"2026-12-01",to:"2027-01-01"};
  state.projects=[project];
  state.transactions=[1,2].map(id=>({...purchase,id,linkedExpenseId:null,project:"shop"}));
  assert.equal(repeatPurchases(date)[0].project,"shop");
  assert.deepEqual(repeatPurchases("2027-01-02"),[]);
  project.archived=true;
  assert.deepEqual(repeatPurchases(date),[]);
});
