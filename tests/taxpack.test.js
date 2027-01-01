import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { defaultState, setState, state } from "../src/state.js";
import { taxPackReport } from "../src/calc/taxpack.js";

test("the rental tax pack keeps the return and logged amounts separate, with both signs and sources", t => {
  t.mock.timers.enable({ apis:["Date"], now:new Date(2026,11,12,12) });
  const previous = state;
  t.after(() => setState(previous));
  setState({ ...defaultState(),
    properties: [
      { id: "rental", kind: "IP", what: "1 Example St", ownership: { Alex: 50, Sam: 50 },
        income: [{ what: "Rent", amount: 20000, freq: "Yearly" }],
        expenses: [
          { id: "insurance", what: "Insurance", amount: 1200, freq: "Yearly" },
          { id: "repairs", what: "Repairs", amount: 450, freq: "Yearly" }
        ], loans: [] },
      { id: "home", kind: "PPOR", what: "Example Home", income: [], expenses: [], loans: [] }
    ],
    taxYears: {
      2025: { properties: { rental: { lines: { rent: 16000 } } } },
      2026: { properties: { rental: { lines: { rent: 18000, repairs: 0 } } } }
    },
    incomeLog: [
      { date: "2026-06-30", amount: 250, target: "rent:rental" },
      { date: "2026-07-15", amount: 1000, target: "rent:rental" },
      { date: "2026-08-01", amount: 1100, target: "rent:rental" },
      { date: "2026-11-01", amount: 1200, target: "rent:rental" }
    ],
    transactions: [
      { date: "2026-07-01", amount: 300, linkedExpenseId: "repairs" },
      { date: "2026-08-15", amount: -50, linkedExpenseId: "repairs" }
    ]
  });
  const report = taxPackReport({ today: "2026-10-01", yearWin: { end: "2027-06-30" } });
  const cells = name => report.rows.find(r => r.cells.line === name)?.cells;
  assert.match(report.subtitle, /26\/27 · logged to 1 Oct/);
  assert.deepEqual(report.rows.filter(r => r.cls === "head").map(r => r.cells.line), ["1 Example St"]);
  assert.deepEqual(cells("Rental income"), {
    line: "Rental income", value: 18000, source: "Typed in", logged: 2100, entries: "2", upto: "1 Aug"
  });
  assert.deepEqual(cells("Insurance"), {
    line: "Insurance", value: -1200, source: "The plan's yearly amount", logged: null, entries: "", upto: ""
  });
  const repairs = cells("Repairs");
  assert.equal(Math.abs(repairs.value), 0);
  assert.deepEqual({ source: repairs.source, logged: repairs.logged, entries: repairs.entries, upto: repairs.upto },
    { source: "Typed in", logged: -250, entries: "2", upto: "15 Aug" });
  assert.equal(cells("Net rental income — 1 Example St").value, 16800);
  assert.equal(cells("Advertising"), undefined);

  const prior = taxPackReport({ today: "2026-10-01", yearWin: { end: "2026-06-30" } });
  assert.match(prior.subtitle, /25\/26$/);
  assert.deepEqual(prior.rows.find(r => r.cells.line === "Rental income").cells, {
    line: "Rental income", value: 16000, source: "Typed in", logged: 250, entries: "1", upto: "30 Jun"
  });
});
