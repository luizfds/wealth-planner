import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { cashShortfallOptions, findCashShortfall, firstCashGap, pendingShortfallAmount, priceCashWithdrawal, shortfallReview } from "../src/calc/cashshortfall.js";
import { shortfallReminders } from "../src/lib/notifications.js";

const today = "2026-06-09";
function household(){
  const accounts = [
    { id:"everyday", name:"Everyday", type:"everyday", link:"asset:cash", buffer:500 },
    { id:"savings", name:"Savings", type:"savings", link:"asset:savings", buffer:500 },
    { id:"home", name:"Home offset", type:"offset", link:"offset:home", buffer:500 },
    { id:"rental", name:"Investment offset", type:"offset", link:"offset:rental", buffer:500 },
    { id:"card", name:"Card", type:"credit" }
  ];
  const loan = id => ({ id, balance:100000, offsetBalance:5400, offsetHistory:[{ date:today,value:5400 }] });
  const asset = (id,amount) => ({ id,category:"Cash",amount,history:[{ date:today,value:amount }] });
  return { accounts, assets:[asset("cash",850),asset("savings",2400)], properties:[{ loans:[loan("home"),loan("rental")] }],
    income:[{ id:"salary", what:"Salary", incomeType:"Net", freq:"Fortnightly", payAnchor:"2026-06-07" }],
    incomeLog:[{ id:"pay",date:"2026-06-07",amount:1500,target:"income:salary",account:"Everyday",what:"Pay" }],
    monthReviews:{"2026-06":{ cardStatements:{ card:[{ start:"2026-05-08",end:"2026-06-07",
      repayment:{due:"2026-06-12",amount:1150,accountId:"everyday"} }] } }},
    savingsGoals:[], transactions:[], transfers:[] };
}
function compare(st, detail = findCashShortfall(st,today)){
  const sources = [["savings",2.5],["home",6],["rental",6.5]].map(([id,rate]) => ({ id, eligible:true, rateKnown:true,
    linked:st.accounts.find(account => account.id === id), cost:amount => amount*rate/100 }));
  const tax = (_,changes) => [...changes].reduce((sum,[source,delta]) => sum + (source.id === "rental" ? delta*.3 : 0),0);
  return cashShortfallOptions(st,today,detail,sources,tax);
}

test("card shortfall uses the stated due date and compares eligible sources after tax", () => {
  const st = household();
  const { gap } = findCashShortfall(st,today);
  assert.deepEqual([gap.account.id,gap.amount,gap.deadline,gap.breach,gap.recovery,gap.costDays,gap.cause],
    ["everyday",800,"2026-06-11","2026-06-12","2026-06-21",10,"Card payment"]);
  const { choices,afterTax } = compare(st);
  assert.equal(afterTax,true);
  assert.deepEqual(choices.map(choice => [choice.account.id,choice.gross,choice.net]),[["savings",.55,.55],["rental",1.42,1],["home",1.32,1.32]]);
});

test("source checks protect goal money, planned transfers, bills and stale balances", () => {
  const st = household();
  st.savingsGoals = [{ accounts:["Savings"] }];
  st.transfers = [{ id:"move",from:"Home offset",to:"Savings",date:"2026-06-18",amount:4450 }];
  st.paydayPlan = { status:"saved",kind:"offset",next:"2026-06-20",amount:4200,accountId:"rental" };
  st.transactions = [{ id:"scheduled",date:"2026-06-24",amount:200,account:"Investment offset",what:"Planned payment" }];
  assert.deepEqual(compare(st).choices,[]);
  st.properties[0].loans[1].offsetHistory[0].date = "2026-04-01";
  assert.equal(compare(st).reason,"balance");
});

test("a saved reminder rechecks dates and amounts and reserves its source for other suggestions", () => {
  const st = household();
  st.shortfallPlan = { status:"saved",targetId:"everyday",sourceId:"savings",amount:800,savedOn:today,due:"2026-06-11",breach:"2026-06-12" };
  const detail = findCashShortfall(st,today);
  assert.equal(shortfallReview(detail,compare(st,detail),today),"");
  assert.equal(pendingShortfallAmount(st,"savings"),800);
  assert.equal(shortfallReminders(st,today)[0].action,"cashshortfall");
  st.monthReviews["2026-06"].cardStatements.card[0].repayment.amount = 1350;
  const updated = findCashShortfall(st,today);
  assert.equal(updated.gap.amount,1000);
  assert.equal(shortfallReview(updated,compare(st,updated),today),"changed");
  st.income[0].payAnchor = "2026-06-11";
  assert.equal(shortfallReview(findCashShortfall(st,today),{choices:[]},today),"covered");
});

test("debits are covered even if same-day pay would hide the shortfall", () => {
  const gap = firstCashGap({ buffer:500,points:[{ date:"2026-06-09",balance:900,events:[] },
    { date:"2026-06-10",balance:1000,events:[{amount:-900,what:"Rent"},{amount:1000,what:"Pay"}] }] },today);
  assert.deepEqual([gap.amount,gap.deadline,gap.recovery,gap.cause],[500,today,"2026-06-10","Rent"]);
});

test("missing mortgage rates and tax inputs leave the corresponding estimate unavailable", () => {
  const source = { rateKnown:true, loan:{ rate:"" }, cost:()=>48 };
  assert.deepEqual(priceCashWithdrawal(source,800,"2026-06-11",10,()=>0),{ gross:null,net:null });
  source.loan.rate = 6;
  assert.deepEqual(priceCashWithdrawal(source,800,"2026-06-11",10,()=>null),{ gross:1.32,net:null });
});
