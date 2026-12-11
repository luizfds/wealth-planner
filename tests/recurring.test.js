import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { recurringBudgetTransactions, cadenceOf, unbudgetedRecurring, risingLines } from "../src/calc/recurring.js";
import { recurringHtml } from "../src/components/recurring.js";

test("cadence from dates: monthly, fortnightly, or none when irregular", function(){
  assert.equal(cadenceOf(["2026-06-03", "2026-07-03", "2026-08-04", "2026-09-03"]), "Monthly");
  assert.equal(cadenceOf(["2026-09-01", "2026-09-15", "2026-09-29"]), "Fortnightly");
  assert.equal(cadenceOf(["2026-09-01", "2026-09-04", "2026-09-30", "2026-10-02"]), null);
  assert.equal(cadenceOf(["2026-09-01", "2026-10-01"]), null, "two charges aren't a pattern");
});

test("repeating payees with no line; groceries-like and stopped ones are left out", function(){
  var tx = [
    { date: "2026-07-05", amount: 15.99, what: "STREAMCO SUBSCRIPTION 001" }, { date: "2026-08-05", amount: 15.99, what: "STREAMCO SUBSCRIPTION 002" },
    { date: "2026-09-05", amount: 15.99, what: "STREAMCO SUBSCRIPTION 003" }, { date: "2026-10-05", amount: 17.99, what: "STREAMCO SUBSCRIPTION 004" },
    { date: "2026-07-01", amount: 80, what: "FERN GROCER" }, { date: "2026-08-01", amount: 210, what: "FERN GROCER" }, { date: "2026-09-01", amount: 35, what: "FERN GROCER" },
    { date: "2026-01-10", amount: 9, what: "OLD APP" }, { date: "2026-02-10", amount: 9, what: "OLD APP" }, { date: "2026-03-10", amount: 9, what: "OLD APP" },
    { date: "2026-07-07", amount: 40, what: "GYM CO", linkedExpenseId: "g" }
  ];
  var r = unbudgetedRecurring(tx, "2026-10-18");
  assert.deepEqual(r.map(function(x){ return x.key; }), ["streamco subscription"]);
  assert.equal(r[0].freq, "Monthly");
  assert.equal(r[0].amount, 15.99);
  assert.deepEqual(r[0].indices, [0, 1, 2, 3]);
  assert.match(recurringHtml(r, []), /data-rc-add="streamco subscription">Add to budget/);
});

test("a line whose recent charges run above its budget", function(){
  var lines = [{ id: "p", what: "Phone", amount: 40, freq: "Monthly" }, { id: "q", what: "Gas", amount: 100, freq: "Monthly" }];
  var tx = [
    { linkedExpenseId: "p", date: "2026-06-02", amount: 40 }, { linkedExpenseId: "p", date: "2026-07-02", amount: 40 },
    { linkedExpenseId: "p", date: "2026-08-02", amount: 45 }, { linkedExpenseId: "p", date: "2026-09-02", amount: 45 }, { linkedExpenseId: "p", date: "2026-10-02", amount: 45 },
    { linkedExpenseId: "q", date: "2026-09-02", amount: 101 }, { linkedExpenseId: "q", date: "2026-10-02", amount: 99 }
  ];
  var r = risingLines(lines, tx);
  assert.equal(r.length, 1);
  assert.equal(r[0].recent, 45);
  assert.equal(r[0].earlier, 40);
  assert.equal(r[0].extraMonthly, 5);
  assert.match(recurringHtml([], r), /Update to \$45\.00/);
});

test("MO-4: a variable line whose history spans its recent charges is not 'charging more'", function(){
  var lines = [{ id: "f", what: "Fuel", amount: 60, freq: "Monthly" }];
  // The last three are close together (~$81) but the history runs $58–$84 — three close
  // draws prove nothing when the range already covers them.
  var tx = [
    { linkedExpenseId: "f", date: "2026-06-02", amount: 58 }, { linkedExpenseId: "f", date: "2026-07-02", amount: 84 },
    { linkedExpenseId: "f", date: "2026-08-02", amount: 62 }, { linkedExpenseId: "f", date: "2026-09-02", amount: 70 },
    { linkedExpenseId: "f", date: "2026-10-02", amount: 80 }, { linkedExpenseId: "f", date: "2026-11-02", amount: 82 },
    { linkedExpenseId: "f", date: "2026-12-02", amount: 81 }
  ];
  assert.equal(risingLines(lines, tx).length, 0);
});

test("calendar month-end cadence handles February in leap and non-leap years", function(){
  assert.equal(cadenceOf(["2024-01-31", "2024-02-29", "2024-03-31", "2024-04-30"]), "Monthly");
  assert.equal(cadenceOf(["2025-01-31", "2025-02-28", "2025-03-31", "2025-04-30"]), "Monthly");
  assert.equal(cadenceOf(["2026-01-15", "2026-02-15", "2026-03-15"]), "Monthly");
});

test("month-end recurring suggestions are estimates, not generated transactions", function(){
  const tx = [
    { date: "2024-01-31", amount: 49, what: "SAMPLE SERVICE" },
    { date: "2024-02-29", amount: 49, what: "SAMPLE SERVICE" },
    { date: "2024-03-31", amount: 49, what: "SAMPLE SERVICE" },
    { date: "2024-04-30", amount: 49, what: "SAMPLE SERVICE" }
  ];
  const original = JSON.stringify(tx);
  const suggestions = unbudgetedRecurring(tx, "2024-05-05");
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].freq, "Monthly");
  assert.equal(suggestions[0].count, 4);
  assert.equal(JSON.stringify(tx), original, "detection does not generate or mutate transactions");
});

test("skipped and irregular calendar periods do not establish a monthly rule", function(){
  assert.equal(cadenceOf(["2024-01-31", "2024-03-31", "2024-06-30"]), null);
  assert.equal(cadenceOf(["2024-01-31", "2024-02-29"]), null);
});

test("repeating-charge suggestions keep ledger positions and exclude events and already budgeted charges", function(){
  const transactions = [
    { id: "event", date: "2026-07-04", what: "Example streaming", amount: 25, project: "event" },
    { id: "jul", date: "2026-07-05", what: "Example streaming", amount: 25 },
    { id: "split", date: "2026-07-06", what: "Example streaming", amount: 25, splitGroup: "receipt" },
    { id: "aug", date: "2026-08-05", what: "Example streaming", amount: 25 },
    { id: "sep", date: "2026-09-05", what: "Example streaming", amount: 25 },
    { id: "future", date: "2026-10-05", what: "Example streaming", amount: 25 }
  ];
  const find = () => unbudgetedRecurring(recurringBudgetTransactions({ transactions }), "2026-09-10");
  const [example] = find();
  assert.deepEqual(example.indices.map(i => transactions[i].id), ["jul", "aug", "sep"]);
  transactions[4].linkedExpenseId = "existing";
  assert.deepEqual(find(), []);
});
