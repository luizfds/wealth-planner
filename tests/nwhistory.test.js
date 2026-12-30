import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { defaultState, setState, state } from "../src/state.js";
import { netWorthOn, shiftDate, recordedMovement } from "../src/calc/nwhistory.js";

test("net worth uses historical values, converts USD shares and caps the offset at the loan balance", t => {
  const previous = state;
  t.after(() => setState(previous));
  setState({ ...defaultState(),
    fx: { usdAud: 1.5 },
    assets: [
      { what: "Fund", category: "Shares", market: "US", amount: 300, history: [{ date: "2026-07-01", value: 200 }, { date: "2026-10-01", value: 300 }] },
      { what: "Savings", category: "Cash", amount: 1000 },
      { what: "Zero balance", category: "Cash", amount: 0 }
    ],
    properties: [
      { what: "Rental", value: 500, history: [{ date: "2026-06-30", value: 450 }],
        loans: [{ balance: 180, offsetBalance: 50, balanceHistory: [{ date: "2026-07-01", value: 200 }],
          offsetHistory: [{ date: "2026-07-01", value: 220 }, { date: "2026-10-01", value: 50 }] }] },
      { what: "Future home", value: 600, history: [{ date: "2026-10-01", value: 600 }], loans: [{ balance: 300 }] }
    ],
    debts: [{ what: "Card", balance: 15, history: [{ date: "2026-07-01", value: 20 }] }]
  });
  const today = "2026-10-01";
  assert.deepEqual(netWorthOn("2026-07-01", today), {
    date: "2026-07-01", total: 730,
    parts: { assets: { Shares: 300 }, property: 450, loans: 200, offsets: 200, debts: 20 },
    partial: ["Savings", "Future home"]
  });
  assert.deepEqual(netWorthOn(today, today), {
    date: today, total: 2030,
    parts: { assets: { Shares: 450, Cash: 1000 }, property: 1050, loans: 500, offsets: 50, debts: 20 },
    partial: []
  });
});

test("shifting report dates clamps to the end of short months across years and leap days", () => {
  assert.equal(shiftDate("2026-03-31", -1), "2026-02-28");
  assert.equal(shiftDate("2024-03-31", -1), "2024-02-29");
  assert.equal(shiftDate("2024-02-29", 12), "2025-02-28");
  assert.equal(shiftDate("2026-12-31", 1), "2027-01-31");
});

test("monthly movement withholds the delta when a loan lacks an opening observation", t=>{
  const previous=state;
  t.after(()=>setState(previous));
  const from="2026-09-30",to="2026-10-31";
  const loan={what:"Home loan",balance:850,balanceHistory:[{date:to,value:850}]};
  setState({...defaultState(),properties:[{history:[{date:from,value:1000}],loans:[loan]}]});
  assert.deepEqual(recordedMovement(from,to,to),{missing:["Home loan"]});
  state.properties[0].loans[0].balanceHistory.push({date:from,value:900});
  assert.equal(recordedMovement(from,to,to).change,50);
});
