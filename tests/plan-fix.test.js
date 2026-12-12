import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { state, setState, migrateState } from "../src/state.js";
import { demoHousehold } from "../src/calc/demo.js";
import { computeNetWorthSeries, recalcComputedItems } from "../src/calc/engine.js";
import { compareScenario } from "../src/calc/compare.js";
import { cashSpendable, badStartSeries } from "../src/calc/outcomes.js";
import { ipProperties } from "../src/calc/property.js";
import { scenarioIncomeMonthly } from "../src/calc/tax.js";
import { sumField } from "../src/calc/ledger.js";
import { liquidityForecast } from "../src/calc/liquidity.js";

// Plan-page remaining-assessment fixes (PL-1/PL-2/PL-3), verified against the demo household
// at 2026-12-12 — the date the assessment probed. Exact figures are the assessment's
// hand-checked values; the structural assertions beside them hold whatever the date.
function demo(){
  var keep = state;
  setState(migrateState(demoHousehold("2026-12-12")));
  recalcComputedItems();
  return keep;
}
function months(net){ return Array.from({ length: 12 }, function(){ return { year: 2026, month: 12, net: net }; }); }

test("PL-1: lowest cash is spendable cash, not the whole non-property portfolio", function(){
  var keep = demo();
  try {
    var spendable = cashSpendable();
    ["Renting", "Buy a house", "Buy an apartment"].forEach(function(sc){
      var c = compareScenario(sc);
      var series = computeNetWorthSeries(sc, 20, { spendable: spendable });
      var lowestSpendable = Math.min.apply(null, series.map(function(p){ return p.lowestSpendable; }));
      var lowestInvestments = Math.min.apply(null, series.map(function(p){ return p.investments; }));
      assert.equal(c.lowestCash, Math.round(lowestSpendable), sc + ": lowestCash is the spendable path's lowest point");
      assert.ok(c.lowestCash < Math.round(lowestInvestments), sc + ": super and the car are not cash");
      assert.equal(c.badStart.lowestCash, Math.round(Math.min.apply(null,
        badStartSeries(sc, 20, { spendable: spendable }).map(function(p){ return p.lowestSpendable; }))),
        sc + ": bad-start lowest cash is spendable too");
    });
    // Assessment's exact figures at 2026-12-12: super (~$298,956) and the car no longer inflate it.
    assert.equal(compareScenario("Renting").lowestCash, 154443);
    assert.equal(compareScenario("Buy a house").lowestCash, -120126);
    assert.equal(compareScenario("Buy an apartment").lowestCash, -43752);
    assert.match(compareScenario("Buy a house").verdict, /cash runs out along the way/,
      "an unfunded scenario's projection spends cash it does not have, and the verdict says so");
  } finally { setState(keep); }
});

test("PL-3: the lender check counts investment-property rent once, at 80%", function(){
  var keep = demo();
  try {
    var rent = ipProperties().reduce(function(s, p){ return s + sumField(p.income || [], "monthly"); }, 0);
    assert.equal(Math.round(rent * 100) / 100, 2556.67);
    // The rent is in scenarioIncomeMonthly (one synthetic row per property) — the check must not
    // also count it at 100% there while serviceability adds 80% of it as rent.
    var income = scenarioIncomeMonthly({ scenario: "Renting" });
    assert.ok(income > rent, "income carries the rent before the fix's exclusion");
    var house = compareScenario("Buy a house").lender, unit = compareScenario("Buy an apartment").lender;
    var propCosts = ipProperties().reduce(function(s, p){ return s + sumField(p.expenses || [], "monthly"); }, 0);
    assert.equal(house.surplus, Math.round(income - rent + rent * 0.8 - house.living - propCosts - house.assessedMonthly),
      "surplus is take-home plus 80% of the rent, less living, property costs and the assessed loans");
    // Assessment's exact figures at 2026-12-12, after the TX-1 PHI-rebate fix (a concurrent
    // worker's change) lifted take-home by $54.17/mo: the old rent-double-counted surpluses on
    // the same tree would read 2,623 and 5,301 — the gap to those is still exactly the rent.
    assert.equal(house.surplus, 66, "was 2,569 with the rent counted at 180%, before the TX-1 fix");
    assert.equal(unit.surplus, 2744, "was 5,247 with the rent counted at 180%, before the TX-1 fix");
    assert.equal(house.assessedMonthly, 10963, "the assessed loans did not move");
    assert.equal(house.ok, true, "still passes — just barely");
  } finally { setState(keep); }
});

test("PL-2: a rate rise is priced on loan balances net of offsets", function(){
  var loan = { balance: 452000, offsetBalance: 26840, rate: 6.24 };
  var stressed = liquidityForecast({ months: months(0), startCash: 0, loans: [loan], stressPct: 2, today: "2026-12-12" });
  assert.equal(stressed.months[0].net, -708.6, "(452,000 − 26,840) × 2% / 12");
  assert.match(stressed.assumptions[0], /about \$709 a month/);
  var gross = liquidityForecast({ months: months(0), startCash: 0, loans: [{ balance: 452000, rate: 6.24 }], stressPct: 2, today: "2026-12-12" });
  assert.equal(gross.months[0].net, -753.33, "a loan with no offset is unchanged");
  var fullyOffset = liquidityForecast({ months: months(0), startCash: 0, loans: [{ balance: 100000, offsetBalance: 100000, rate: 6 }], stressPct: 2, today: "2026-12-12" });
  assert.equal(fullyOffset.months[0].net, 0, "a fully offset loan pays no extra interest");
});
