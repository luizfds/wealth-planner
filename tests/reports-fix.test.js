import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state, setState, migrateState } from "../src/state.js";
import { demoHousehold, demoReceipts } from "../src/calc/demo.js";
import { recalcComputedItems, totalNetWorthValue } from "../src/calc/engine.js";
import { incomeTargets } from "../src/calc/received.js";
import { cashflowReport, taxReport, incomeStatementReport, moneyFlowReport, lenderPackReport, netWorthReport, propertyReturnsReport, yearInReviewReport, buildReport } from "../src/calc/reports.js";
import { taxPackReport } from "../src/calc/taxpack.js";
import { reconcileYear } from "../src/calc/reconcile.js";
import { reportOpts, reportShown, reportFrame, useReportFrame, reportsPageHtml, reportCsv, reportPrintHtml, pinReport, reconcileHtml, reportSummaryHtml } from "../src/components/reports.js";
import { monthDetailUi } from "../src/components/monthdetail.js";

// Remaining-pages assessment, Reports findings RP-1..RP-15 (RP-4 is the franking
// worker's). Every figure is probed against the demo household at 2026-12-12.
var TODAY = "2026-12-12";
var FY2526 = { start: "2025-07-01", end: "2026-06-30", label: "FY25/26" };

function withDemo(fn){
  var keepState = state, keepKey = reportShown.key, keepFrame = { ...reportFrame }, keepYm = monthDetailUi.ym, keepSaved = state.savedReports;
  try {
    setState(migrateState(demoHousehold(TODAY)));
    recalcComputedItems();
    demoReceipts(state, TODAY, incomeTargets());
    fn();
  } finally { setState(keepState); reportShown.key = keepKey; Object.assign(reportFrame, keepFrame); monthDetailUi.ym = keepYm; state.savedReports = keepSaved; }
}
function r2(n){ return Math.round((Number(n) || 0) * 100) / 100; }

test("RP-1: the year in review states one kept figure, in the table, the narrative, the verdict and the reconciliation", function(){
  withDemo(function(){
    useReportFrame("review", {});
    var rep = yearInReviewReport(reportOpts(TODAY));
    var kept = rep.rows.find(function(r){ return r.cells.item === "Kept"; }).cells.v;
    assert.equal(kept, 89731.31);
    // The table adds up: money in less spending less loan interest is the kept figure.
    var tin = rep.rows.find(function(r){ return r.cells.item === "Money in"; }).cells.v;
    var tout = rep.rows.find(function(r){ return r.cells.item === "Spent"; }).cells.v;
    var interest = rep.rows.find(function(r){ return r.cells.item === "Loan interest and fees"; }).cells.v;
    assert.equal(r2(tin - tout - interest), kept);
    assert.match(rep.narrative[0], /47% of what came in was kept/);
    var money = rep.sections.find(function(s){ return s.key === "money"; });
    assert.match(money.verdict, /\$89,731 kept, 47%/);
    // The reconciliation's spending leaves the investment's rates and insurance out.
    assert.equal(money.reconcile.spending.total, 75591.42);
    assert.equal(money.reconcile.kept, kept);
  });
});

test("RP-2: the tax summary reconciles — income plus the rental result less deductions is taxable income", function(){
  withDemo(function(){
    var rep = taxReport({ fy: 2026 });
    var row = function(label){ return rep.rows.find(function(r){ return r.cells.line === label; }); };
    assert.equal(row("Rental result").cells.Alex, -4647.69);
    assert.equal(row("Rental result").cells.Sam, -4647.69);
    ["Alex", "Sam"].forEach(function(p){
      assert.equal(r2(row("Income").cells[p] + row("Rental result").cells[p] - (row("Deductions") ? row("Deductions").cells[p] : 0)), row("Taxable income").cells[p]);
    });
  });
});

test("RP-3: the income statement counts the loan repayments the bank takes, and Where the money goes keeps the same kept", function(){
  withDemo(function(){
    useReportFrame("income", {});
    var rep = incomeStatementReport(reportOpts(TODAY));
    var loans = rep.rows.find(function(r){ return r.cells.line === "Investment loan repayments"; }).cells;
    assert.equal(loans.total, 11909.96);
    assert.equal(loans.plan, 11909.97);
    assert.equal(loans["2026-07"], 2210.83);
    assert.equal(loans["2026-12"], 855.81, "the month in progress is prorated, as the plan is");
    var kept = rep.rows.find(function(r){ return r.cells.line === "Kept"; }).cells.total;
    assert.equal(kept, 39000.56);
    useReportFrame("flow", {});
    var flow = moneyFlowReport(reportOpts(TODAY));
    assert.equal(flow.chart.nodes.find(function(n){ return n.id === "loans"; }).value, 11909.96);
    assert.equal(r2(flow.chart.nodes.find(function(n){ return n.id === "kept"; }).value), kept);
  });
});

test("RP-5: the lender pack lists the contracted purchase — settling, price, loan, cash to bring", function(){
  withDemo(function(){
    var rep = lenderPackReport({ today: TODAY });
    var items = rep.rows.map(function(r){ return r.cells.item; });
    assert.ok(items.includes("Committed purchases"));
    assert.ok(items.includes("2 Sample Rd — settling 10 Feb 2027"));
    var cell = function(label){ return rep.rows.find(function(r){ return r.cells.item === label; }).cells.year; };
    assert.equal(cell("2 Sample Rd — price"), 720000);
    assert.equal(cell("2 Sample Rd — loan at settlement"), 576000);
    assert.equal(cell("2 Sample Rd — cash to bring at settlement"), 172837);
  });
});

test("RP-6: Month in detail has Pin / Print / CSV actions, a real month report behind them, and no cashflow fall-through", function(){
  withDemo(function(){
    monthDetailUi.ym = "2026-11";
    useReportFrame("month", {});
    var rep = buildReport("month", reportOpts(TODAY));
    assert.equal(rep.title, "Month in detail");
    assert.equal(rep.subtitle, "November 2026");
    assert.equal(rep.rows.find(function(r){ return r.cells.item === "Left"; }).cells.amount, 10244.59);
    assert.equal(rep.rows.find(function(r){ return r.cells.item === "Money in" && r.cls === "total"; }).cells.amount, 15653.34);
    var csv = reportCsv();
    assert.equal(csv.filename, "wealth-planner-month-november-2026.csv");
    assert.ok(csv.rows.some(function(r){ return r[0] === "Left" && r[1] === 10244.59; }));
    var print = reportPrintHtml();
    assert.match(print, /November 2026/);
    assert.match(print, /Money in/);
    assert.doesNotMatch(print, /Monthly cash flow/);
    var page = reportsPageHtml(reportOpts(TODAY));
    assert.match(page, /data-report-pin/);
    assert.match(page, /data-report-print/);
    assert.match(page, /data-report-csv/);
    var pinned = pinReport();
    assert.equal(pinned.name, "Month in detail · November 2026");
    assert.equal(pinned.frame.month, "2026-11");
  });
});

test("RP-7: property returns' printed rows add up, to the cent", function(){
  withDemo(function(){
    var rep = propertyReturnsReport({ today: TODAY });
    var cell = function(label){ return rep.rows.find(function(r){ return r.cells.line === label; }).cells["demo-ip"]; };
    // RP-4: the Tax effect line now prints the rate it uses beside the label.
    var taxEffect = rep.rows.find(function(r){ return String(r.cells.line).indexOf("Tax effect") === 0; }).cells["demo-ip"];
    assert.equal(cell("Cash after repayments and tax"), r2(cell("Cash after repayments") + taxEffect));
    assert.equal(cell("Total return (growth, cash after interest, tax)"), r2(cell("Value growth") + cell("Cash after interest") + taxEffect));
  });
});

test("RP-8: cashflow's running column is labelled a running net, from $0", function(){
  withDemo(function(){
    var rep = cashflowReport({ today: TODAY });
    assert.equal(rep.columns.find(function(c){ return c.key === "running"; }).label, "Running net");
    assert.match(rep.note, /starts at \$0 at the start of the period — it isn't your balance/);
  });
});

test("RP-9: switching reports with a budget comparison active leaves the Compare select showing what the frame holds", function(){
  withDemo(function(){
    useReportFrame("categories", { compare: "budget", group: "merchant" });
    reportShown.key = "cashflow";
    reportOpts(TODAY);
    assert.equal(reportFrame.compare, "none");
    assert.match(reportsPageHtml(reportOpts(TODAY)), /<option value="none" selected>Nothing<\/option>/);
  });
});

test("RP-10: the rental tax pack's phone summary shows the logged figure up front", function(){
  withDemo(function(){
    useReportFrame("taxpack", {});
    var rep = taxPackReport(reportOpts(TODAY));
    var html = reportSummaryHtml(rep);
    assert.match(html, /data-report-field="logged"/);
    assert.match(html, /\$14,266/);
  });
});

test("RP-11: the net worth statement's adjustments row is labelled by what it actually is", function(){
  withDemo(function(){
    var rep = netWorthReport({ today: TODAY });
    var row = rep.rows.find(function(r){ return /Adjustments/.test(r.cells.item); });
    // No pinned figure: the gap is the engine's live net worth less the last recorded
    // total, and the live side includes the Family car, whose declining-balance value uses
    // the real wall clock (engine.js uses Date.now()), so the absolute drifts ~$1 a day.
    var owned = rep.rows.find(function(r){ return r.cells.item === "Total owned"; }).cells.now;
    var owed = rep.rows.find(function(r){ return r.cells.item === "Total owed"; }).cells.now;
    assert.ok(Math.abs(row.cells.now - r2(totalNetWorthValue() - (owned + owed))) < 0.02);
    assert.equal(row.cells.item, "Adjustments (current amounts vs the last recorded values)");
  });
});

test("RP-12: the lender pack footnotes why its assets differ from the net worth statement's", function(){
  withDemo(function(){
    var lender = lenderPackReport({ today: TODAY });
    var nw = netWorthReport({ today: TODAY });
    var lenderAssets = lender.rows.find(function(r){ return r.cells.item === "Total assets"; }).cells.year;
    var nwOwned = nw.rows.find(function(r){ return r.cells.item === "Total owned"; }).cells.now;
    // No pinned figure: the gap is the net worth statement's own Adjustments row (the live
    // car value against its last recorded one), which drifts with the wall clock — see RP-11.
    var adj = nw.rows.find(function(r){ return /Adjustments/.test(r.cells.item); });
    assert.equal(r2(lenderAssets - nwOwned), adj ? adj.cells.now : 0);
    assert.match(lender.note, /the Net worth statement values the same things at the last recorded balance/);
    assert.equal(lender.rows.find(function(r){ return r.cells.item === "Net position"; }).cells.year,
      nw.rows.find(function(r){ return r.cells.item === "Net worth"; }).cells.now, "the bottom lines still agree");
  });
});

test("RP-13: spending one-offs over all dates keeps the household's first transaction as the window start", function(){
  withDemo(function(){
    useReportFrame("categories", { range: "all", scope: "oneoff" });
    assert.equal(reportOpts(TODAY).win.start, "2025-07-01");
  });
});

test("RP-14: a future monthly-review month renders as this month", function(){
  withDemo(function(){
    useReportFrame("budget", { range: "review", reviewMonth: "2030-01" });
    assert.equal(reportOpts(TODAY).reviewMonth, "2026-12");
  });
});

test("RP-15: the year's reconciliation marks a move Not known where its balance wasn't recorded, instead of a $0-start figure", function(){
  withDemo(function(){
    var r = reconcileYear(FY2526, { today: TODAY });
    var move = function(key){ return r.moves.find(function(m){ return m.key === key; }); };
    assert.equal(move("cash").known, false);
    assert.equal(move("offsets").known, false);
    assert.equal(move("loans").known, false);
    assert.equal(move("shares").known, true);
    assert.equal(r.unaccounted, null);
    var html = reconcileHtml(r, false);
    assert.match(html, /Not known/);
    assert.doesNotMatch(html, /401,211/);
    assert.match(html, /Unaccounted/);
  });
});
