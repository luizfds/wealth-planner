import { test } from "node:test";
import assert from "node:assert/strict";
import { matchOffsetTransfers, checkPendingOffset } from "../src/calc/offsetfollowthrough.js";
import { priceOffsetAllocations } from "../src/calc/offsetplanner.js";

const accounts = [
  { id: "account-cash", link: "asset:cash", name: "Cash" },
  { id: "account-home", link: "offset:home", name: "Home offset" },
  { id: "account-rental", link: "offset:rental", name: "Rental offset" }
];
const plan = { source: "cash", start: "2026-11-01", savedOn: "2026-11-02", allocations: [
  { id: "home", amount: 1000 }, { id: "rental", amount: 500, start: "2026-11-04" }
] };
const transfer = (id, target, amount, date) => ({ id, from: "Cash", fromId: "account-cash", to: target.name, toId: target.id, amount, date });

test("matches each uniquely recorded leg after the plan and loan start dates", () => {
  const home = transfer("x1", accounts[1], 1000, "2026-11-03");
  const rental = transfer("x2", accounts[2], 500, "2026-11-04");
  const early = transfer("x3", accounts[2], 500, "2026-11-03");
  const household = { accounts, transfers: [home, rental, early] };
  assert.deepEqual(matchOffsetTransfers(household, [["plan", plan]], "2026-11-05").get("plan"), [home, rental]);
  assert.equal(matchOffsetTransfers(household, [["plan", plan]], "2026-11-03").size, 0);
  assert.equal(matchOffsetTransfers(household, [["plan", plan], ["other", plan]], "2026-11-05").size, 0);
  assert.equal(matchOffsetTransfers({ accounts, transfers: [home, rental, { ...home, id: "duplicate" }] },
    [["plan", plan]], "2026-11-05").size, 0);
});

test("prices fixed allocations using the offset's available capacity and full cash opportunity cost", () => {
  const result = priceOffsetAllocations({
    source: { cost: amount => amount * .02 },
    allocations: [{ amount: 10000, target: { fraction: 1, loan: { balance: 11000, offsetBalance: 6000, rate: 6 } } }],
    start: "2026-07-01", end: "2027-07-01", taxDelta: () => 0, countFullAllocation: true
  });
  assert.equal(result.avoided, 300);
  assert.equal(result.forgone, 200);
  assert.equal(result.net, 100);
});

test("a saved transfer is checked on its scheduled date using only the allocated amount", () => {
  const source = { balance:2000, rateKnown:true, cost:() => 0 };
  const target = { fraction:1, start:"2026-12-14", loan:{ balance:8000, offsetBalance:1000, rate:6 } };
  const input = {
    source, legs:[{ amount:1200, target }], today:"2026-12-09", start:"2026-12-11", days:365, taxDelta:() => 0,
    timingFor(amount, date){
      assert.equal(date,"2026-12-14");
      assert.equal(amount,1200);
      return { room:1800 };
    }
  };
  const ready = checkPendingOffset(input);
  assert.equal(ready.reason,null);
  assert.equal(ready.price.net,72);
  assert.equal(checkPendingOffset({ ...input, timingFor:() => ({ room:950 }) }).reason,"buffer");
  assert.equal(checkPendingOffset({ ...input, timingFor:() => null }).reason,"forecast");
  assert.equal(checkPendingOffset({ ...input, earmarked:true }).reason,"earmarked");
  assert.equal(checkPendingOffset({ ...input, legs:[{ amount:1200, target:{ ...target, currentOffset:7200 } }] }).reason,"capacity");
  assert.equal(checkPendingOffset({ ...input, source:{ ...source, cost:() => 100 } }).reason,"savings");
});
