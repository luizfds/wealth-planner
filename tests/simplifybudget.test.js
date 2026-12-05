import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyBudgetSimplification, budgetSimplification, simplifiableLines } from "../src/calc/simplifybudget.js";
import { applySuggestions } from "../src/calc/import-rules.js";

const today = "2026-11-20";
const line = (id, amount, category) => ({ id, what:id, amount, category, freq:"Monthly", classification:"Wants", account:"Example Card" });
const row = (linkedExpenseId, date, amount) => ({ linkedExpenseId, date, amount });
const pack = () => ({
  shared:[line("Books",80,"Books"), line("Games",60,"Hobbies")],
  transactions:[...['08','09','10'].flatMap(month=>[row("Books",`2026-${month}-05`,40),row("Games",`2026-${month}-07`,20)]),
    { ...row("Books","2026-11-06",50), splitGroup:"order", receipts:[{id:"sample"}] },
    { ...row("Games","2026-11-06",20), splitGroup:"order" }],
  importRules:[{id:"paper",match:"paper shop",linkedExpenseId:"Books"},{id:"play",match:"play shop",linkedExpenseId:"Games"}]
});

test("combine previews the budget and preserves past lines, split allocations and receipts",()=>{
  const st = pack();
  const draft = { mode:"combine", ids:["Books","Games"], name:"Hobbies", amount:100 };
  const plan = budgetSimplification(st,draft,today);
  assert.deepEqual([plan.before,plan.typical,plan.amount,plan.moved.length],[140,60,100,2]);
  const original = structuredClone(st);
  const undo = applyBudgetSimplification(st,plan,"hobbies");
  assert.deepEqual(st.shared.map(l=>[l.id,l.startDate,l.endDate,l.amount]),[
    ["Books",undefined,"2026-10-31",80],["Games",undefined,"2026-10-31",60],["hobbies","2026-11-01",undefined,100]]);
  assert.deepEqual(st.transactions.slice(0,-2),original.transactions.slice(0,-2));
  assert.deepEqual(st.transactions.slice(-2).map(t=>[t.linkedExpenseId,t.category,t.what,t.amount,t.splitGroup,t.receipts?.[0]?.id]),[
    ["hobbies","Books","Books",50,"order","sample"],["hobbies","Hobbies","Games",20,"order",undefined]]);
  const bank = ["2026-10-20","2026-11-20"].map(date=>({date,direction:"debit",description:"PAPER SHOP"}));
  assert.deepEqual(applySuggestions(bank,st.importRules,st.shared).map(r=>[r.suggestion.linkedExpenseId,r.suggestion.category]),[["Books","Books"],["hobbies","Books"]]);
  assert.ok(undo());
  assert.deepEqual(st,original);
});

test("retiring a line keeps past statements on that line and uses the category for future charges",()=>{
  const st = pack();
  const plan = budgetSimplification(st,{ mode:"retire",ids:["Games"] },today);
  const undo = applyBudgetSimplification(st,plan,null);
  const bank = ["2026-10-20","2026-11-20"].map(date=>({date,direction:"debit",description:"PLAY SHOP"}));
  assert.deepEqual(applySuggestions(bank,st.importRules,st.shared).map(r=>[r.suggestion.linkedExpenseId,r.suggestion.category]),[["Games","Hobbies"],[null,"Hobbies"]]);
  assert.equal(st.transactions.at(-1).linkedExpenseId,"Games");
  assert.ok(undo());
  assert.equal(st.shared[1].endDate,undefined);
});

test("validates selected lines, insufficient history, and an undo after new spending",()=>{
  const st = pack();
  st.shared.push(line("Trips",200,"Travel"),line("Tax tools",40,"Work"),{ ...line("Reserve",75,"Car"), irregular:true });
  st.trips = [{lineId:"Trips"}];
  st.scenarioChanges = { Future:[{kind:"amount",rowId:"Tax tools",amount:25}] };
  assert.deepEqual(simplifiableLines(st,today).map(l=>l.id),["Books","Games"]);
  const draft = { mode:"combine",ids:["Books","Games"],name:"Hobbies",amount:"" };
  assert.match(budgetSimplification(st,draft,today).error,/monthly amount/);
  assert.match(budgetSimplification(st,{...draft,ids:["Trips","Games"]},today).error,/changed/);
  const original = st.transactions;
  st.transactions = [];
  assert.equal(budgetSimplification(st,{...draft,amount:100},today).typical,null);
  st.transactions = original;
  st.shared[0].classification = "Needs";
  assert.match(budgetSimplification(st,{...draft,amount:100},today).error,/same Essential or Lifestyle/);
  st.shared[0].classification = "Wants";
  const undo = applyBudgetSimplification(st,budgetSimplification(st,{...draft,amount:100},today),"hobbies");
  st.transactions.push(row("hobbies",today,45));
  assert.equal(undo(),false);
});
