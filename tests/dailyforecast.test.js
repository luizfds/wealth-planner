import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { state, setState, migrateState } from "../src/state.js";
import { dailyBalance, payEvents, accountForecast, forecastWarnings, purchaseCashCheck } from "../src/calc/dailyforecast.js";

test("Buying checks the paying account and shares its daily forecast with linked event payments", function(){
  const today = "2026-11-03";
  const purchase = { id:"buy", price:700000, deposit:50000, loanAmount:625000,
    settlementDate:"2026-11-21", settlementAccountId:"bank", costs:[
      {id:"legal", what:"Conveyancing", amount:600, dueDate:"2026-12-04", paidFrom:"savings"},
      {id:"search", what:"Searches", amount:100, dueDate:"2026-11-03", paidFrom:"savings"}
    ] };
  const sofa = { id:"sofa", name:"Sofa", budget:2000, paymentDate:"2026-11-08", paymentAccountId:"bank" };
  const st = { purchases:[purchase], accounts:[{id:"bank",type:"everyday",name:"Example Everyday",link:"asset:cash"},
    {id:"savings",type:"savings",name:"Example Saver",link:"asset:reserve"}], assets:[
    {id:"cash",category:"Cash",amount:26000,history:[{date:today,value:26000}]},
    {id:"reserve",category:"Cash",amount:5000,history:[{date:today,value:5000}]}
  ], projects:[{id:"furnishing",name:"Furnishing",purchaseId:purchase.id,budget:2400,items:[sofa]}], transactions:[] };
  const check = () => purchaseCashCheck(st, purchase, today);
  const first = check();
  assert.equal(first.amount,25000);
  assert.equal(first.settlement.balance,-1000);
  assert.deepEqual(first.groups.map(g=>[g.phase,g.date,g.account.name,g.balance]), [
    ["before",today,"Example Saver",4900],
    ["before","2026-11-08","Example Everyday",24000],
    ["at","2026-11-21","Example Everyday",-1000],
    ["after","2026-12-04","Example Saver",4300]
  ]);
  assert.deepEqual(first.undated,[{id:"furnishing",name:"Furnishing",amount:400}]);
  sofa.paymentDate = "2026-11-21";
  assert.equal(check().settlement.payments.length,2,"payments from the same account on settlement day share one balance");
  assert.equal(check().settlement.balance,-1000);
  sofa.paymentDate = "2026-11-22";
  assert.equal(check().settlement.balance,1000);
  st.transactions.push({ id:"search-paid",forProperty:"buy",forCost:"search",date:today,amount:100,account:"Example Saver" });
  assert.ok(!check().groups.some(g=>g.date===today),"a posted cost no longer appears as due");
});

test("Buying explains when the settlement account cannot be checked", function(){
  const today = "2026-11-03";
  const purchase = { id:"buy", price:100000, settlementDate:"2026-11-21" };
  const st = { purchases:[purchase], accounts:[{id:"bank",name:"Example Everyday",type:"everyday"}] };
  const check = () => purchaseCashCheck(st,purchase,today).settlement;
  assert.equal(check().status,"unassigned");
  purchase.settlementAccountId = "bank";
  assert.equal(check().status,"no-balance");
  assert.equal(check().balance,null);
  purchase.settlementDate = "2027-03-01";
  assert.equal(check().status,"outside");
  purchase.settlementDate = "2026-11-01";
  assert.equal(check().status,"past");
  purchase.settlementDate = "";
  assert.equal(check().status,"undated");
});

test("each pay and bill lands on its own day, and spending comes off every day", function(){
  var f = dailyBalance({ start: 1000, today: "2026-11-01", days: 10, spendDaily: 10, buffer: 500,
    events: [{ date: "2026-11-03", amount: -800, what: "Rent" }, { date: "2026-11-05", amount: 2000, what: "Pay" }, { date: "2026-11-01", amount: -99, what: "Already in today's balance" }] });
  assert.equal(f.points.length, 11);
  assert.deepEqual(f.points.slice(0, 7).map(function(p){ return [p.date, p.balance]; }),
    [["2026-11-01", 1000], ["2026-11-02", 990], ["2026-11-03", 180], ["2026-11-04", 170], ["2026-11-05", 2160], ["2026-11-06", 2150], ["2026-11-07", 2140]]);
  assert.deepEqual(f.lowest, { date: "2026-11-04", balance: 170 });
  assert.deepEqual(f.below, { date: "2026-11-03", balance: 180 });
  assert.equal(f.end, 2100); // 1,000 − 800 + 2,000 − 10 days × $10
  assert.equal(dailyBalance({ start: 1000, today: "2026-11-01", days: 3, events: [], spendDaily: 0, buffer: "" }).below, null, "no buffer, no warning");
});

test("pay is read from what has landed in the account, on its rhythm, at its last amount", function(){
  var log = [
    { date: "2026-09-10", amount: 2400, account: "Bank One Everyday", target: "net:Alex" },
    { date: "2026-09-24", amount: 2400, account: "Bank One Everyday", target: "net:Alex" },
    { date: "2026-10-08", amount: 2400, account: "Bank One Everyday", target: "net:Alex" },
    { date: "2026-10-22", amount: 2450, account: "Bank One Everyday", target: "net:Alex" },
    { date: "2026-10-15", amount: 900, account: "Bank One Saver", target: "net:Sam" }
  ];
  assert.deepEqual(payEvents(log, "Bank One Everyday", "2026-11-01", "2026-12-01").map(function(e){ return [e.date, e.amount]; }),
    [["2026-11-05", 2450], ["2026-11-19", 2450]]);
});

test("an invented month from a household: the balance rolls, the bills land on their days, and the warning shows", function(){
  var keep = state;
  try {
    setState(migrateState({
      scenarios: ["Today"], baselineScenario: "Today", scenarioModel: 2,
      assets: [{ id: "c1", what: "Bank One Everyday", category: "Cash", amount: 1500, history: [{ date: "2026-10-31", value: 1500 }] }],
      accounts: [{ id: "a1", name: "Bank One Everyday", type: "everyday", link: "asset:c1", buffer: 400 }],
      shared: [
        { id: "rent", what: "Rent", amount: 2600, freq: "Monthly", account: "Bank One Everyday", homeCost: true },
        { id: "power", what: "Power", amount: 180, freq: "Monthly", account: "Bank One Everyday" }
      ],
      transactions: [
        { date: "2026-08-02", what: "Rent", amount: 2600, account: "Bank One Everyday", linkedExpenseId: "rent" },
        { date: "2026-09-02", what: "Rent", amount: 2600, account: "Bank One Everyday", linkedExpenseId: "rent" },
        { date: "2026-10-02", what: "Rent", amount: 2600, account: "Bank One Everyday", linkedExpenseId: "rent" },
        { date: "2026-08-18", what: "Power", amount: 180, account: "Bank One Everyday", linkedExpenseId: "power" },
        { date: "2026-09-18", what: "Power", amount: 180, account: "Bank One Everyday", linkedExpenseId: "power" },
        { date: "2026-10-18", what: "Power", amount: 180, account: "Bank One Everyday", linkedExpenseId: "power" },
        { date: "2026-10-20", what: "Fern Café", amount: 450, account: "Bank One Everyday" }
      ],
      incomeLog: [
        { date: "2026-09-12", amount: 1800, account: "Bank One Everyday", target: "net:Alex" },
        { date: "2026-09-26", amount: 1800, account: "Bank One Everyday", target: "net:Alex" },
        { date: "2026-10-10", amount: 1800, account: "Bank One Everyday", target: "net:Alex" },
        { date: "2026-10-24", amount: 1800, account: "Bank One Everyday", target: "net:Alex" }
      ]
    }));
    var f = accountForecast(state, state.accounts[0], "2026-10-31", 35);
    assert.equal(f.points[0].balance, 1500);
    var on = function(d){ return f.points.find(function(p){ return p.date === d; }); };
    assert.deepEqual(on("2026-11-02").events.map(function(e){ return [e.what, e.amount]; }), [["Rent", -2600]]);
    assert.deepEqual(on("2026-11-07").events.map(function(e){ return [e.kind, e.amount]; }), [["pay", 1800]]);
    assert.deepEqual(on("2026-11-18").events.map(function(e){ return [e.what, e.amount]; }), [["Power", -180]]);
    assert.deepEqual(on("2026-12-02").events.map(function(e){ return e.what; }), ["Rent"]);
    assert.equal(f.spendDaily, 5, "$450 of day-to-day spending over 90 days");
    // 1,500 − 2 days × $5 − 2,600 = −1,110 on 2 November, under the $400 buffer from that day; the
    // lowest is the day before pay, 6 November: −1,110 − 4 × $5 = −1,130.
    assert.deepEqual(f.below, { date: "2026-11-02", balance: -1110 });
    assert.deepEqual(f.lowest, { date: "2026-11-06", balance: -1130 });
    assert.equal(forecastWarnings(state, "2026-10-31").length, 1);
    state.accounts[0].buffer = "";
    assert.equal(forecastWarnings(state, "2026-10-31").length, 0);
  } finally { setState(keep); }
});

test("the funding account sees event and Buying commitments once, linked payments reduce today's plan", function(){
  const today = "2026-11-30";
  const st = {
    assets:[{ id:"saver-cash", what:"Savings", category:"Cash", amount:6000, history:[{date:today, value:6000}] },
      { id:"other-cash", what:"Everyday", category:"Cash", amount:3000, history:[{date:today, value:3000}] }],
    accounts:[{ id:"saver", name:"Savings", type:"savings", link:"asset:saver-cash" },
      { id:"other", name:"Everyday", type:"everyday", link:"asset:other-cash" }],
    projects:[{ id:"home", name:"Home setup", budget:1000, items:[
      { id:"sofa", name:"Sofa", budget:900, paymentDate:"2026-12-06", paymentAccountId:"saver" },
      { id:"chair", name:"Chair", budget:100, paymentDate:"2026-12-07" }
    ] }],
    purchases:[{ id:"buy", what:"Example home", price:100000, deposit:10000, loanAmount:89000, settlementDate:"2026-12-09", settlementAccountId:"saver",
      costs:[{ id:"legal", amount:400 }] }],
    transactions:[{ date:"2026-11-29", amount:400, forProperty:"buy", forCost:"legal", account:"Savings" },
      { id:"deposit", date:"2026-11-28", amount:250, project:"home", eventItemId:"sofa", account:"Savings" }]
  };
  setState(migrateState(st));
  const [account, other] = state.accounts;
  const f = accountForecast(state, account, today, 12);
  assert.deepEqual(f.points.flatMap(p => p.events).map(e => [e.date, e.amount]), [
    ["2026-12-06", -650], ["2026-12-09", -1000]
  ]);
  assert.equal(f.spendDaily, 0, "event and property money do not inflate daily spending");
  assert.equal(accountForecast(state, other, today, 12).points.flatMap(p => p.events).length, 0);
  state.transactions.push({ id:"sofa", date:today, amount:650, project:"home", eventItemId:"sofa", account:"Savings" });
  assert.deepEqual(accountForecast(state, account, today, 12).points.flatMap(p => p.events).map(e => e.amount), [-1000]);
  state.transactions.pop();
  state.projects[0].items[0].paymentDate = today;
  assert.equal(accountForecast(state, account, today, 12).points[0].events[0].amount, -650);
});
