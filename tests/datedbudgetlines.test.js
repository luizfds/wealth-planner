import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../src/state.js";
import { setPeriod } from "../src/calc/ledger.js";
import { computeSharedGroups, budgetLineOptgroupsHtml } from "../src/components/expenses-lines.js";
import { budgetMonthlyTotal } from "../src/components/expenses-bills.js";

test("dated replacements appear in the plan only once across the cutover and remain available in transaction pickers", t => {
  const shared = state.shared;
  const categories = state.categories;
  const home = state.home;
  const properties = state.properties;
  t.mock.timers.enable({ apis:["Date"], now:new Date(2027,0,10,12) });
  t.after(() => { Object.assign(state,{ shared,categories,home,properties }); setPeriod(null,""); });
  state.home = {};
  state.properties = [];
  state.categories = ["Pets"];
  const food = { what:"Pet food", category:"Pets", freq:"Monthly", classification:"Needs" };
  state.shared = [
    { ...food, id:"old-food", amount:299, endDate:"2026-12-31", budgetReplacement:"new-food" },
    { ...food, id:"new-food", amount:420, startDate:"2027-01-01" }
  ];
  for(const [year, month, current, amount] of [[2026,"2026-12","old-food",299], [2027,"2027-01","new-food",420]]){
    setPeriod(year,month);
    for(const axis of ["type","category","flex","property"]){
      const groups = computeSharedGroups(axis);
      const [active, inactive] = groups;
      assert.deepEqual(active.items.map(line => line.id),[current]);
      assert.equal(Math.round(active.monthly),amount);
      assert.equal(inactive.inactive,true);
      assert.equal(inactive.monthly,0);
      assert.equal(groups.length,2);
    }
    assert.equal(Math.round(budgetMonthlyTotal()),amount);
  }
  const picker = budgetLineOptgroupsHtml("old-food");
  assert.match(picker,/value="old-food" selected/);
  assert.match(picker,/value="new-food"/);
});
