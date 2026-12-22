import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { allocationDecision, decisionReview, decisionSnapshot, fundingCost, fundingOption, moneyDecisionQuestion } from "../src/calc/moneydecisions.js";

const today = "2026-12-10";
const example = {
  amount:5000, today, minimum:18000, reserve:8000, source:{ balance:15000, rateKnown:true, cost:amount => amount * .035 },
  sourceRoom:6500, priority:"access", years:1,
  goal:{ left:8000, monthly:1000 },
  offset:{ net:125, avoided:300, forgone:175, allocations:[{ amount:5000,target:{ id:"offset", name:"Example offset" } }] }
};

test("priority changes the recommendation, with a cash guard and an explicit loss scenario", () => {
  assert.equal(allocationDecision(example).recommendation,"offset");
  const goal = allocationDecision({ ...example, priority:"goal" });
  assert.equal(goal.recommendation,"goal");
  const contribution = goal.rows.find(row => row.kind === "goal");
  assert.deepEqual([contribution.originalDate,contribution.goalDate],["2027-08","2027-03"]);
  assert.equal(allocationDecision({ ...example, priority:"growth", years:1 }).recommendation,"offset");
  const long = allocationDecision({ ...example, priority:"growth", years:5 });
  assert.equal(long.recommendation,"invest");
  assert.deepEqual(long.rows.find(row => row.kind === "invest").outcomes.map(point => point.value),[4250,5000,5400]);
  assert.equal(allocationDecision({ ...example, priority:"growth", years:5, sourceRoom:1000 }).recommendation,"reserve");
  assert.equal(allocationDecision({ ...example, offset:{ ...example.offset, net:null } }).recommendation,"reserve");
  assert.equal(allocationDecision({ ...example, sourceRoom:null }).recommendation,"reserve");
  assert.equal(moneyDecisionQuestion("Where should my $5,000 of spare cash go?").amount,5000);
  assert.equal(moneyDecisionQuestion("How much did I spend on groceries?"),null);
});

test("purchase funding compares the outstanding payments exactly once and keeps recorded debits", () => {
  const input = { start:6200, spendDaily:0, buffer:1000, unassignedCards:[], unassignedBills:[], unpricedPurchaseBills:[],
    events:[{ date:"2026-12-20",amount:-600,eventId:"example-purchase" },
      { date:"2027-01-04",amount:-100,eventId:"example-purchase",transactionId:"known-payment" }] };
  const pending = [{date:"2026-12-20",amount:-600},{date:"2027-01-10",amount:-1800}];
  const account = {id:"savings",buffer:1000};
  const estimate = fundingOption(input, account, pending, "example-purchase", today);
  assert.deepEqual([estimate.baseline.balance,estimate.low.balance,estimate.ready],[6100,3700,true]);
  const cost = fundingCost({ rateKnown:true, cost:amount=>amount*.05 },pending,today,"2027-12-10");
  assert.ok(cost > 100 && cost < 120);
});

test("review flags a due date, changed affordability, cost, goal date or outstanding amount", () => {
  const row = allocationDecision(example).rows.find(row => row.kind === "offset");
  const snapshot = decisionSnapshot(row,5000);
  const saved = { snapshot, reviewOn:"2027-01-10" };
  assert.equal(decisionReview(saved,snapshot,today),"");
  assert.match(decisionReview(saved,{ ...snapshot, cash:snapshot.cash - 600 },today),/cash forecast changed/);
  assert.match(decisionReview(saved,{ ...snapshot, ready:false },today),/fresh comparison/);
  assert.match(decisionReview(saved,{ ...snapshot, amount:4000 },today),/amount left to pay/);
  assert.match(decisionReview(saved,snapshot,"2027-01-10"),/review date/);
});
