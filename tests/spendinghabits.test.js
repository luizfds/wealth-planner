import test from "node:test";
import assert from "node:assert/strict";
import { savedSpendingHabits, spendingHabitPrompt, upcomingHabits, habitDraft } from "../src/calc/spendinghabits.js";
import { forecastInputs } from "../src/calc/dailyforecast.js";

const today = "2026-06-04";
const cash = { id:"cash", name:"Example Cash", type:"everyday" };
const groceries = { id:"food", what:"Groceries", category:"Groceries", billKind:"spending" };
const payment = (what, date, amount, other = {}) => ({ what, date, amount, account:cash.name, ...other });
const shop = [9, 16, 23, 30].flatMap((day, i) => [
  payment("Example Market", "2026-05-" + String(day).padStart(2,"0"), 30 + i * 10, { linkedExpenseId:groceries.id }),
  payment("Example Grocer", "2026-05-" + String(day + 1).padStart(2,"0"), 20 + i * 10, { category:"Groceries" })
]);
const training = [8, 15, 22, 29].map(day => payment("Example Training", "2026-05-" + String(day).padStart(2,"0"), 60));
const pet = ["2026-04-09", "2026-04-23", "2026-05-08", "2026-05-21"].map((date, i) => payment("Example Pet Food", date, 38 + i * 4));

test("Kit combines weekend grocery spending across merchants and misses weekdays", () => {
  const st = { accounts:[cash], shared:[groceries], transactions:[...shop, payment("Example Grocer","2026-06-03",250,{ category:"Groceries" })] };
  const prompt = spendingHabitPrompt(st,today);
  assert.equal(prompt.label,"Weekend groceries");
  assert.equal(prompt.due,"2026-06-06");
  assert.equal(prompt.amount,80);
  assert.equal(prompt.evidence.length,8);
  assert.equal(spendingHabitPrompt(st,"2026-06-02"),null);
  st.transactions.push(payment("Example Market","2026-06-06",38,{ linkedExpenseId:groceries.id }));
  assert.equal(spendingHabitPrompt(st,"2026-06-06"),null);
});

test("weekly training and variable fortnightly pet supplies are detected in time", () => {
  const st = { accounts:[cash], transactions:[...training, ...pet] };
  const prompt = spendingHabitPrompt(st,today);
  assert.equal(prompt.label,"Example Pet Food");
  assert.equal(prompt.frequency,"Fortnightly");
  assert.equal(prompt.amount,44);
  st.spendingHabits = { [prompt.key]:{ skipped:prompt.due } };
  const next = spendingHabitPrompt(st,today);
  assert.deepEqual([next.label,next.due],["Example Training","2026-06-05"]);
  st.spendingHabits[next.key] = { status:"paused" };
  assert.equal(spendingHabitPrompt(st,today),null);
  assert.equal(savedSpendingHabits(st,today,[])[0].settings.status,"paused");
});

test("confirmed habits replace only their share of the daily allowance and respect scheduled or logged payments", () => {
  const st = { accounts:[cash], transactions:[...training, payment("Lunch","2026-06-01",90)] };
  const { key } = spendingHabitPrompt(st,today);
  assert.equal(forecastInputs(st,cash,today,7).spendDaily,3.67);
  st.spendingHabits = { [key]:{ status:"active", label:"Training", amount:70 } };
  let f = forecastInputs(st,cash,today,7);
  assert.equal(f.spendDaily,1);
  assert.deepEqual(f.events.map(e => [e.kind,e.date,e.amount,e.what]),[["habit","2026-06-05",-70,"Training (expected)"]]);
  st.spendingHabits[key].skipped = "2026-06-05";
  f = forecastInputs(st,cash,today,7);
  assert.equal(f.spendDaily,1);
  assert.equal(f.events.length,0);
  delete st.spendingHabits[key].skipped;
  st.transactions.push(payment("Example Training","2026-06-05",60));
  f = forecastInputs(st,cash,today,7);
  assert.deepEqual(f.events.map(e => [e.kind,e.date,e.amount]),[["spend","2026-06-05",-60]]);
  f = forecastInputs(st,cash,"2026-06-05",9);
  assert.deepEqual(f.events.map(e => [e.kind,e.date,e.amount]),[["habit","2026-06-12",-70]]);
  assert.equal(f.spendDaily,1);
});

test("identified bills and linked refunds stay separate, and mixed accounts only support reminders", () => {
  const card = { id:"card", name:"Example Card", type:"credit" };
  const bill = { id:"regular", what:"Example subscription", billKind:"bill" };
  const st = { accounts:[cash,card], shared:[bill],
    transactions:[...training.map((row,i) => ({ ...row, linkedExpenseId:bill.id, id:"test-" + i })), ...shop] };
  for(let i=0;i<shop.length;i+=2) st.transactions[training.length+i] = { ...shop[i], category:"Groceries", account:card.name };
  const prompt = spendingHabitPrompt(st,today);
  assert.equal(prompt.label,"Weekend groceries");
  assert.equal(prompt.account,null);
  st.spendingHabits = { [prompt.key]:{ status:"active" } };
  assert.equal(forecastInputs(st,cash,today,7).events.some(e => e.kind === "habit"),false);
  st.transactions = training.map((row,i) => ({ ...row, id:"test-" + i }));
  st.transactions.push(payment("Refund","2026-05-30",-60,{ refundOf:"test-3" }));
  assert.equal(spendingHabitPrompt(st,today),null);
});

test("upcoming routines prepare editable defaults without combining separate purchases",()=>{
  const st={accounts:[cash],shared:[groceries],transactions:[...training,...pet,...shop]};
  const habits=upcomingHabits(st,today);
  assert.deepEqual(habits.map(h=>h.label),["Example Pet Food","Example Training","Weekend groceries"]);
  const draft=habitDraft(habits[1]);
  assert.equal(draft.note,"Example Training");
  assert.equal(draft.amount,60);
  assert.equal(draft.accountId,"cash");
  const weekend=habitDraft(habits[2]);
  assert.equal(weekend.amount,"");
  assert.equal(weekend.note,"");
  assert.equal(weekend.category,"Groceries");
  assert.equal(st.transactions.length,16);
});
