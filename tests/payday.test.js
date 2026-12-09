import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { latestPay, paydayWindow } from "../src/calc/payday.js";

function example(){
  return {
    income:[{ id:"pay", freq:"Fortnightly", payAnchor:"2026-06-10", what:"Example pay", incomeType:"Net" }],
    incomeLog:[{ id:"receipt", target:"income:pay", date:"2026-06-09", account:"Everyday", amount:4200 }],
    accounts:[{ id:"bank", type:"everyday", name:"Everyday", link:"asset:cash", buffer:500 }],
    assets:[{ id:"cash", category:"Cash", amount:4200, history:[{ date:"2026-06-09", value:4200 }] }],
    projects:[{ id:"insurance", name:"Insurance", budget:2950, items:[
      { id:"premium", name:"Premium", budget:2950, paymentDate:"2026-06-24", paymentAccountId:"bank" }
    ] }]
  };
}
test("early confirmed pay plans through the next cycle and protects bills due that day", () => {
  const st = example(), today = "2026-06-09";
  const receipt = latestPay(st, today);
  assert.equal(receipt.next, "2026-06-24");
  const window = () => paydayWindow(st, receipt, today, { householdRoom:2000, committed:0 });
  assert.deepEqual([window().total, window().buffer, window().available], [2950,500,750]);
  st.projects[0].items[0].budget += 300;
  assert.equal(window().available, 450);
  assert.equal(latestPay(st,"2026-06-24"), null);
});
test("an existing plan reserves headroom without deducting from pay the household can still allocate", () => {
  const st = example(), today = "2026-06-09";
  const receipt = latestPay(st, today);
  const decision = options => paydayWindow(st, receipt, today, options);
  assert.equal(decision({ householdRoom:600, committed:200 }).available,400);
  assert.equal(decision({ householdRoom:null, committed:0 }).available,null);
  delete st.accounts[0].buffer;
  assert.equal(decision({ householdRoom:600, committed:0 }).issue,"buffer");
});

test("an upcoming card payment with no known payer asks for the funding account", () => {
  const st = example(), today = "2026-06-09";
  st.accounts.push({ id:"card", name:"Example Card", type:"credit", payDay:12, statementStartDay:1 });
  st.transactions = [{ date:"2026-05-28", what:"Example purchase", account:"Example Card", amount:200 }];
  assert.deepEqual(paydayWindow(st,latestPay(st,today),today,{ householdRoom:2000, committed:0 }),
    { issue:"card", label:"Example Card" });
});
