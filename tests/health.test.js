import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../src/state.js";
import { dataHealthChecks } from "../src/calc/health.js";

test("names used twice: accounts warn, other things are worth knowing", () => {
  const keep = { accounts: state.accounts, assets: state.assets, properties: state.properties, debts: state.debts };
  try {
    state.accounts = [{ name: "Everyday" }, { name: "everyday " }, { name: "Savings" }];
    state.assets = [{ what: "Fern Fund" }, { what: "Fern Fund" }];
    state.properties = [{ what: "1 Example St", loans: [{ what: "Main" }, { what: "Main" }] }];
    state.debts = [];
    const c = dataHealthChecks({ today: "2026-10-28", items: [] });
    const acc = c.find(x => x.id === "dup-accounts"), other = c.find(x => x.id === "dup-names");
    assert.equal(acc.severity, "warn"); assert.match(acc.detail, /everyday/);
    assert.equal(other.severity, "info"); assert.match(other.detail, /Fern Fund/); assert.match(other.detail, /Main/);
  } finally { Object.assign(state, keep); }
});

test("a manual mortgage line duplicating the loan's repayment is flagged (T-10)", () => {
  const keep = { accounts: state.accounts, assets: state.assets, properties: state.properties, debts: state.debts, shared: state.shared, home: state.home, scenarios: state.scenarios, baselineScenario: state.baselineScenario, activeScenario: state.activeScenario, income: state.income };
  try {
    state.scenarios = ["Renting"]; state.baselineScenario = "Renting"; state.activeScenario = "Renting";
    state.income = [];
    state.home = { Renting: [] };
    state.properties = [{ id: "p1", kind: "PPOR", what: "Home", loans: [{
      id: "loan1", balance: 500000, rate: 6, termYears: 30, repaymentType: "PI",
      budgetRepayment: true, settlementDate: "2020-01-01" }] }];
    state.shared = [{ id: "m1", what: "Mortgage", amount: 2997.75, freq: "Monthly" }];
    const c = dataHealthChecks({ today: "2026-12-11", items: [] });
    const dup = c.find(x => x.id === "dup-mortgage");
    assert.ok(dup, "the duplicate is flagged");
    assert.equal(dup.severity, "warn");
    assert.match(dup.detail, /same payment/);
    assert.match(dup.detail, /Delete the manual line/);
  } finally { Object.assign(state, keep); }
});
