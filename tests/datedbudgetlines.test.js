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

test("linked rates use their active months across financial-year reports and the year-end review", async t => {
  const { budgetActualReport, categoryReport, incomeStatementReport, reportCsvRows } = await import("../src/calc/reports.js");
  const { useReportFrame, reportOpts, reportFrame, reportsPageHtml } = await import("../src/components/reports.js");
  const { applyBudgetComparison, budgetComparison } = await import("../src/calc/closeyear.js");
  const today = "2027-07-02";
  const win = { start: "2026-07-01", end: "2027-06-30", label: "FY26/27" };
  const food = { what: "Pet food", category: "Pets", freq: "Monthly", classification: "Needs" };
  const lines = [
    { ...food, id: "old", amount: 299, endDate: "2026-12-31", budgetReplacement: "new" },
    { ...food, id: "new", amount: 420, startDate: "2027-01-01" },
    { ...food, id: "unrelated", amount: 10, startDate: "2027-05-01", endDate: "2027-05-31" }
  ];
  const transactions = Array.from({length:12}, (_, n) => ({
    date: new Date(Date.UTC(2026, 6 + n, 20)).toISOString().slice(0, 10),
    linkedExpenseId: n < 6 ? "old" : "new", amount: n < 6 ? 299 : 420
  }));
  const fields = { shared: lines, home: {}, yearBasis: "financial", properties: [], transactions,
    income: [], incomeLog: [], assets: [], transfers: [], projects: [], trips: [], accounts: [] };
  const saved = Object.fromEntries(Object.keys(fields).map(key => [key, state[key]]));
  t.after(() => { Object.assign(state, saved); setPeriod(null, ""); useReportFrame("cashflow"); });
  Object.assign(state, fields);
  setPeriod(2026, "", today);

  const opts = { win, today, budgetLines: lines, classOf: () => "Needs" };
  const report = budgetActualReport(opts);
  assert.equal(report.rows.length, 3, "unlinked lines with the same name stay separate");
  const main = report.rows.find(row => row.drill === "budget:new");
  assert.deepEqual([main.cells.plan, main.cells.actual, main.cells.diff], [4314, 4314, 0]);
  assert.deepEqual(report.drillRows.get(main.drill).periods.map(p => [p.start, p.end, Math.round(p.plan)]), [
    ["2026-07-01", "2026-12-31", 1794], ["2027-01-01", "2027-06-30", 2520]
  ]);
  assert.equal(report.drillRows.get(main.drill).rows.length, 12);
  assert.ok(reportCsvRows(report).rows.some(row => row.slice(-3).join(",") === "4314,4314,0"));
  useReportFrame("budget");
  reportFrame.open[main.drill] = true;
  assert.match(reportsPageHtml(opts), /Budget period[\s\S]*31 Dec 2026[\s\S]*1 Jan 2027/);

  for(const range of ["period", "custom"]){
    useReportFrame("categories", { range, from: win.start, to: win.end, compare: "budget" });
    const pet = categoryReport(reportOpts(today)).rows.find(row => row.cells.cat === "Pets");
    assert.deepEqual([pet.cells.total, pet.cells.cmp], [4314, 4324]);
  }
  const income = incomeStatementReport(opts).rows.find(row => row.cells.line === "Essentials");
  assert.deepEqual([income.cells.total, income.cells.plan], [4314, 4324]);
  const close = budgetComparison(lines, transactions, 2026, today);
  assert.deepEqual(close.rows.map(row => [row.planned, row.actual, row.diff, row.canApply]),
    [[1794, 1794, 0, false], [2520, 2520, 0, false]]);
  assert.equal(applyBudgetComparison(lines, transactions, 2026, ["old", "new"], today), 0);
  assert.deepEqual(lines.slice(0, 2).map(row => row.amount), [299, 420]);
});

test("mid-month handovers respect inclusive dates and flexible rollover uses historical plans", async () => {
  const { budgetMonthsInWindow, plannedBudgetInWindow } = await import("../src/calc/ledger.js");
  const { flexMonth } = await import("../src/calc/flexbudget.js");
  const { monthReviewSpending } = await import("../src/calc/monthreview.js");
  const common = { freq: "Monthly", category: "Pets", flexKind: "flex" };
  const old = { ...common, id: "old", amount: 299, endDate: "2026-12-31" };
  const next = { ...common, id: "new", amount: 420, startDate: "2027-01-01" };
  const tx = [{date: "2026-12-20", amount: 250, category: "Pets", linkedExpenseId: "old"}];
  const jan = flexMonth([old, next].map(item => ({ item, monthly: item.amount })), tx, "2027-01",
    { rollover: { Pets: "2026-12" } });
  assert.deepEqual([jan.planned, jan.rolled, jan.left], [420, 49, 469]);
  assert.equal(budgetMonthsInWindow({}, "2028-02-01", "2028-02-29"), 1);
  assert.equal(budgetMonthsInWindow({}, "2028-02-10", "2028-02-09"), 0);
  assert.ok(Math.abs(plannedBudgetInWindow({...next, startDate: "2027-01-16"}, "2027-01-10", "2027-01-20") - 420 * 5 / 31) < 1e-6);
  const summary = monthReviewSpending({ transactions: [] }, "2027-01", [
    { ...old, endDate: "2027-01-15" }, { ...next, startDate: "2027-01-16" }
  ]);
  assert.equal(summary.plannedSpend, 361.45);
});
