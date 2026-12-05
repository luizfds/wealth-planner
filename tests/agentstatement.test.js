import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { statementTotals, logAgentStatement, removeAgentStatement, statementsForFy, waterRatesLine, feeLine } from "../src/calc/agentstatement.js";

function fixture(){
  var p = { id: "p1", what: "1 Example St", kind: "IP", income: [{ what: "Rent", amount: 500, freq: "Weekly", account: "Bank One" }],
    expenses: [{ id: "pm", what: "Agent fee", computed: true }, { id: "wr", what: "Water rates" }, { id: "mt", what: "Maintenance" }] };
  return { st: { incomeLog: [], transactions: [], properties: [p] }, p: p };
}

test("a statement adds up: in, out, and what reached you", function(){
  assert.deepEqual(statementTotals({ rent: 2000, water: 120.5, fees: 125.5, waterRates: 300, others: [{ amount: 95 }] }), { moneyIn: 2120.5, moneyOut: 520.5, net: 1600 });
});

test("logging one writes rent received and the bills paid from it, and undoes cleanly", function(){
  var f = fixture();
  assert.equal(waterRatesLine(f.p).id, "wr");
  assert.equal(feeLine(f.p).id, "pm", "the fee line, by name");
  var rec = logAgentStatement(f.st, f.p, { date: "2026-03-01", rent: 2000, water: 120, fees: 126, waterRates: 300, others: [{ lineId: "mt", amount: 94, what: "Plumber" }], account: "Bank One" });
  assert.equal(rec.net, 1600);
  assert.deepEqual(f.st.incomeLog.map(function(r){ return [r.target, r.amount, r.account]; }), [["rent:p1", 1600, "Bank One"]]);
  // Item 275: the fee is a transaction on the fee line, like the bills — the rent entry stays
  // what reached you, so the fee isn't counted twice.
  assert.deepEqual(f.st.transactions.map(function(t){ return [t.linkedExpenseId, t.amount, t.account]; }), [["wr", 300, ""], ["mt", 94, ""], ["pm", 126, ""]]);
  var feeTx = f.st.transactions.find(function(t){ return t.id === rec.feeTxId; });
  assert.equal(feeTx.what, "Management fees");
  assert.equal(feeTx.date, "2026-03-01");
  assert.equal(f.p.agentStatements.length, 1);
  assert.equal(removeAgentStatement(f.st, f.p, rec.id), true);
  assert.equal(f.st.incomeLog.length + f.st.transactions.length + f.p.agentStatements.length, 0);
});

test("the fee line is the engine's computed line when it's there, else one named like it", function(){
  var f = fixture();
  f.p.expenses.unshift({ id: "pmFee6", what: "Property Manager Fee", computed: true });
  assert.equal(feeLine(f.p).id, "pmFee6", "the computed line wins over a named one");
  assert.equal(feeLine({ expenses: [{ id: "x", what: "Management fees" }] }).id, "x");
  assert.equal(feeLine({ expenses: [{ id: "x", what: "Insurance" }] }), null);
});

test("a statement with no fee logs no fee transaction", function(){
  var f = fixture();
  var rec = logAgentStatement(f.st, f.p, { date: "2026-03-01", rent: 2000, fees: 0, account: "Bank One" });
  assert.equal(rec.feeTxId, null);
  assert.equal(f.st.transactions.length, 0);
});

test("a fee with no fee line on the property still logs, without a line", function(){
  var f = fixture();
  f.p.expenses = [{ id: "wr", what: "Water rates" }];
  assert.equal(feeLine(f.p), null);
  var rec = logAgentStatement(f.st, f.p, { date: "2026-03-01", rent: 2000, fees: 126, account: "Bank One" });
  var feeTx = f.st.transactions.find(function(t){ return t.id === rec.feeTxId; });
  assert.equal(feeTx.linkedExpenseId, null);
  assert.equal(feeTx.category, "Investment property", "like a bill without a line");
  assert.equal(feeTx.amount, 126);
});

test("an empty statement writes nothing", function(){
  var f = fixture();
  assert.equal(logAgentStatement(f.st, f.p, { date: "2026-03-01" }), null);
  assert.equal(f.st.incomeLog.length, 0);
});

test("a financial year's statements add up to the annual summary", function(){
  var f = fixture();
  logAgentStatement(f.st, f.p, { date: "2026-06-30", rent: 1000, fees: 60 });
  logAgentStatement(f.st, f.p, { date: "2026-07-01", rent: 1000, water: 50, fees: 60, waterRates: 200 });
  logAgentStatement(f.st, f.p, { date: "2026-08-01", rent: 1000, fees: 60 });
  var s = statementsForFy(f.p, 2026);
  assert.deepEqual(s, { count: 2, rent: 2000, water: 50, fees: 120, waterRates: 200, other: 0, net: 1730 });
});
