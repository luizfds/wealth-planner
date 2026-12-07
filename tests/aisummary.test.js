import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { defaultState, setState, state } from "../src/state.js";
import { aiAggregateSnapshot, anonymiser, deanonymiser, householdSummary } from "../src/calc/aisummary.js";

test("the AI summary includes only fixed aggregates and excludes user-entered text", t => {
  const previous = state;
  t.after(() => setState(previous));
  setState({ ...defaultState(),
    scenarios: ["Example Baseline", "Example Alternative"],
    baselineScenario: "Example Baseline",
    activeScenario: "Example Alternative",
    fx: { usdAud: 1.5 },
    income: [
      { person: "Alex Example", what: "Example Employer", amount: 2000, freq: "Monthly", incomeType: "Gross" },
      { what: "Excluded income", amount: 100, freq: "Monthly", incomeType: "Net" }
    ],
    shared: [
      { what: "Example Essentials", amount: 1200, freq: "Yearly", classification: "Needs" },
      { what: "Example Extras", amount: 1200, freq: "Yearly", classification: "Wants" },
      { what: "Example Unclassified", amount: 240, freq: "Yearly" },
      { what: "Computed expense", amount: 111, freq: "Monthly", classification: "Needs", computed: true }
    ],
    home: {
      "Example Baseline": [{ what: "Example Rent", amount: 500, freq: "Monthly" }],
      "Example Alternative": [{ what: "Example Move", amount: 900, freq: "Monthly" }]
    },
    assets: [
      { what: "Example Bank", category: "Cash", amount: 6000 },
      { what: "Example Holding", category: "Shares", market: "US", amount: 1000 },
      { what: "Example Super", category: "Super", amount: 3500 },
      { what: "Example Token", category: "Crypto", amount: 100 },
      { what: "Example Vehicle", category: "Vehicle", amount: 300 }
    ],
    accounts: [{ name: "Example Account" }],
    debts: [{ what: "Example Card", balance: 100 }]
  });
  const findings = [
    { kind: "risk", title: "Example Sensitive Finding" }, { kind: "risk" },
    { kind: "good" }, { kind: "opportunity" }, { kind: "info" }
  ];
  const options = { today: "2026-09-01" };
  const snapshot = aiAggregateSnapshot(findings, options);
  const atCentPrecision = Object.fromEntries(Object.entries(snapshot).map(([key, value]) =>
    [key, typeof value === "number" ? Math.round(value * 100) / 100 : value]));
  assert.deepEqual(atCentPrecision, {
    householdGrossAnnual: 24000, budgetNeedsMonthly: 100, budgetWantsMonthly: 100,
    budgetUnclassifiedMonthly: 20, housingMonthly: 500, netWorth: 11300,
    cashAssets: 6000, investmentAssets: 5100, otherAssets: 300,
    essentialMonthly: 620, liquidReserve: 6000, findingRiskCount: 2, findingOpportunityCount: 1, findingGoodCount: 1
  });
  const summary = householdSummary(findings, options);
  assert.match(summary, /Net worth: \$11,300/);
  assert.match(summary, /Risk findings \(count\): 2/);
  assert.doesNotMatch(summary, /Example|Excluded income|Computed expense/);
});

test("local label substitution matches full labels without mistaking Account 10 for Account 1", t => {
  const previous = state;
  t.after(() => setState(previous));
  setState({ ...defaultState(), income: [{ person: "Alex Example", incomeType: "Gross" }],
    accounts: [{ name: "Example Bank" }, { name: "Example Bank Savings" }] });
  const hide = anonymiser();
  const show = deanonymiser();
  assert.equal(hide("Alex Example uses Example Bank Savings and Example Bank"), "Partner A uses Account 2 and Account 1");
  assert.equal(show("Partner A uses Account 2 and Account 10"), "Alex Example uses Example Bank Savings and Account 10");
});
