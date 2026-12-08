import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { defaultState, setState, state } from "../src/state.js";
import { computeNetWorthSeries, recalcComputedItems } from "../src/calc/engine.js";
import { calcLandTax, landTaxByState, landTaxForProperty, landTaxDetailForProperty, totalLandTax, landTaxableProperties, projectedLandTaxByProperty } from "../src/calc/property.js";

// Rates checked for the 2026 NSW and VIC assessments and 2026–27 QLD assessment — see LAND_TAX_BRACKETS. These assertions are worked from the
// published scales by hand, so they double as the record of what the table is supposed to say: if
// a state revises its rates, these fail and name the bracket that moved.

test("below the threshold is nil in every state", () => {
  assert.equal(calcLandTax("NSW", 1000000), 0);
  assert.equal(calcLandTax("NSW", 1074999), 0);
  assert.equal(calcLandTax("NSW", 1075000), 0);
  assert.equal(calcLandTax("NSW", 1075001), 100.016);
  assert.equal(calcLandTax("VIC", 49999), 0);
  assert.equal(calcLandTax("QLD", 599999), 0);
});

test("NSW: $100 + 1.6% above the general threshold", () => {
  // $1,575,000 is $500,000 over the $1,075,000 threshold -> 100 + 0.016*500000
  assert.equal(calcLandTax("NSW", 1575000), 100 + 8000);
});

test("NSW: the premium bracket takes over above $6,571,000", () => {
  // $7,571,000 is $1,000,000 over -> 88,036 + 2%
  assert.equal(calcLandTax("NSW", 6571000), 88036);
  assert.equal(calcLandTax("NSW", 7571000), 88036 + 20000);
  // Just under the premium threshold still uses the general rate.
  assert.equal(Math.round(calcLandTax("NSW", 6570000)), Math.round(100 + 0.016 * (6570000 - 1075000)));
});

test("VIC: the bottom brackets are flat amounts, not marginal", () => {
  assert.equal(calcLandTax("VIC", 50000), 500);
  assert.equal(calcLandTax("VIC", 99999), 500);
  assert.equal(calcLandTax("VIC", 100000), 975);
  assert.equal(calcLandTax("VIC", 299999), 975);
});

test("VIC: marginal brackets start at $300,000", () => {
  assert.equal(calcLandTax("VIC", 300000), 1350);
  assert.equal(calcLandTax("VIC", 400000), 1650);
  assert.equal(calcLandTax("VIC", 600000), 2250);
  assert.equal(calcLandTax("VIC", 700000), 2850);
  assert.equal(calcLandTax("VIC", 1000000), 4650);
  assert.equal(calcLandTax("VIC", 1500000), 4650 + 0.009 * 500000);
  assert.equal(calcLandTax("VIC", 1800000), 11850);
  assert.equal(calcLandTax("VIC", 2000000), 15150);
  assert.equal(calcLandTax("VIC", 3000000), 31650);
  assert.equal(calcLandTax("VIC", 4000000), 58150);
});

test("QLD: individual scale", () => {
  assert.equal(calcLandTax("QLD", 600000), 500);
  assert.equal(calcLandTax("QLD", 800000), 2500);
  assert.equal(calcLandTax("QLD", 1000000), 4500);
  assert.equal(calcLandTax("QLD", 2000000), 4500 + 0.0165 * 1000000);
  assert.equal(calcLandTax("QLD", 3000000), 37500);
  assert.equal(calcLandTax("QLD", 4000000), 50000);
  assert.equal(calcLandTax("QLD", 5000000), 62500);
  assert.equal(calcLandTax("QLD", 6000000), 80000);
  assert.equal(calcLandTax("QLD", 10000000), 150000);
  assert.equal(calcLandTax("QLD", 11000000), 172500);
});

test("a state with no table returns null, not zero", () => {
  // "we don't have that scale" and "you owe nothing" must not look the same.
  assert.equal(calcLandTax("TAS", 5000000), null);
  assert.equal(calcLandTax("Other", 5000000), null);
  assert.equal(calcLandTax(undefined, 5000000), null);
});

function withProperties(properties, fn){
  const prev = state.properties;
  state.properties = properties;
  try { fn(); } finally { state.properties = prev; }
}

test("a principal home is exempt and is not aggregated with the investments", () => {
  withProperties([
    { id: "h1", what: "Home", kind: "PPOR", state: "NSW", landValue: 2000000 },
    { id: "p1", what: "IP", kind: "IP", state: "NSW", landValue: 900000 }
  ], () => {
    assert.equal(landTaxableProperties().length, 1);
    // The IP alone is under the $1,075,000 threshold. If the home were aggregated in, the
    // combined $2.9m would be taxed instead — the error this exemption exists to avoid.
    assert.equal(totalLandTax(), 0);
  });
});

test("two properties in one state are one aggregated assessment, not two", () => {
  withProperties([
    { id: "p1", what: "A", kind: "IP", state: "NSW", landValue: 700000 },
    { id: "p2", what: "B", kind: "IP", state: "NSW", landValue: 700000 }
  ], () => {
    const groups = landTaxByState();
    assert.equal(groups.length, 1);
    assert.equal(groups[0].landValue, 1400000);
    // Each alone would be under the threshold and pay nothing; together they are taxed.
    assert.equal(calcLandTax("NSW", 700000), 0);
    assert.equal(groups[0].tax, 100 + 0.016 * (1400000 - 1075000));
    assert.ok(groups[0].tax > 0, "aggregation is the whole point");
  });
});

test("states are assessed separately, never pooled", () => {
  withProperties([
    { id: "p1", what: "A", kind: "IP", state: "NSW", landValue: 900000 },
    { id: "p2", what: "B", kind: "IP", state: "QLD", landValue: 500000 }
  ], () => {
    const groups = landTaxByState();
    assert.equal(groups.length, 2);
    // Both are under their own state's threshold, so pooling them would invent a bill.
    assert.equal(totalLandTax(), 0);
  });
});

test("each property's share adds back up to the state's real bill", () => {
  withProperties([
    { id: "p1", what: "A", kind: "IP", state: "VIC", landValue: 900000 },
    { id: "p2", what: "B", kind: "IP", state: "VIC", landValue: 300000 }
  ], () => {
    const g = landTaxByState()[0];
    const summed = g.properties.reduce((s, p) => s + p.tax, 0);
    assert.ok(Math.abs(summed - g.tax) < 1e-9, "apportionment must be lossless");
    // Apportioned by land value, so the bigger block carries three quarters of it.
    assert.ok(Math.abs(g.properties[0].share - 0.75) < 1e-9);
    assert.ok(Math.abs(landTaxForProperty("p1") - g.tax * 0.75) < 1e-9);
  });
});

test("a property's share is not what it would pay standing alone", () => {
  withProperties([
    { id: "p1", what: "A", kind: "IP", state: "NSW", landValue: 700000 },
    { id: "p2", what: "B", kind: "IP", state: "NSW", landValue: 700000 }
  ], () => {
    // Alone: nothing. Aggregated: half of a real bill. The non-linearity is the point.
    assert.equal(calcLandTax("NSW", 700000), 0);
    assert.ok(landTaxForProperty("p1") > 0);
  });
});

test("properties with no land value or an unsupported state are left out", () => {
  withProperties([
    { id: "p1", what: "No land value", kind: "IP", state: "NSW", landValue: 0 },
    { id: "p2", what: "Unsupported", kind: "IP", state: "TAS", landValue: 5000000 },
    { id: "p3", what: "No state", kind: "IP", landValue: 5000000 }
  ], () => {
    assert.equal(landTaxableProperties().length, 0);
    assert.equal(totalLandTax(), 0);
    assert.equal(landTaxForProperty("p2"), 0);
  });
});

// The caption on the computed expense row has to say which of two different things the figure is.
test("landTaxDetailForProperty reports the group it was assessed with", () => {
  withProperties([
    { id: "p1", what: "A", kind: "IP", state: "NSW", landValue: 700000 },
    { id: "p2", what: "B", kind: "IP", state: "NSW", landValue: 700000 }
  ], () => {
    const d = landTaxDetailForProperty("p1");
    assert.equal(d.groupCount, 2);
    assert.equal(d.groupLandValue, 1400000);
    assert.equal(d.landValue, 700000);
    // Naming this property's own $700,000 would caption the figure with a value that owes $0.
    assert.equal(calcLandTax("NSW", d.landValue), 0);
    assert.ok(d.tax > 0);
  });
});

test("a lone property reports a group of one, so it can be captioned plainly", () => {
  withProperties([
    { id: "p1", what: "A", kind: "IP", state: "NSW", landValue: 1575000 }
  ], () => {
    const d = landTaxDetailForProperty("p1");
    assert.equal(d.groupCount, 1);
    assert.equal(d.groupLandValue, 1575000);
    assert.equal(d.tax, calcLandTax("NSW", 1575000));
  });
});

test("landTaxDetailForProperty is null for a property that isn't assessed", () => {
  withProperties([{ id: "h1", what: "Home", kind: "PPOR", state: "NSW", landValue: 2000000 }], () => {
    assert.equal(landTaxDetailForProperty("h1"), null);
    assert.equal(landTaxForProperty("h1"), 0);
  });
});

// Item 288 (M12): the projection used to charge today's land tax every year — land values
// grow and thresholds don't move, so a growing portfolio's tax was understated. The projection
// now grows the land value at the property rate (NSW on its three-year average) against
// today's table, in today's dollars. The table itself is not indexed: NSW's thresholds are
// frozen in the legislation and VIC/QLD move them irregularly by budget, so no defensible
// growth rate exists for them — the row's note says the projection uses today's table.
test("projected land tax grows the land value, NSW on its three-year average", () => {
  withProperties([
    { id: "p1", what: "A", kind: "IP", state: "NSW", landValue: 1575000 }
  ], () => {
    // Year 0 is today's tax: $100 + 1.6% of the $500,000 over the $1,075,000 threshold.
    assert.equal(projectedLandTaxByProperty(0, 5, 3).p1, 8100);
    // Year 1: the three-year average is $1,575,000 × (1.05⁻¹ + 1 + 1.05) ÷ 3 = $1,576,250,
    // taxed at $8,120 and deflated by 1.03 into today's dollars.
    assert.ok(Math.abs(projectedLandTaxByProperty(1, 5, 3).p1 - 7883.50) < 0.01);
    // The average lags the value by a year, so the tax still climbs as the value grows.
    assert.ok(Math.abs(projectedLandTaxByProperty(5, 5, 3).p1 - 11692.72) < 0.01);
    assert.ok(Math.abs(projectedLandTaxByProperty(10, 5, 3).p1 - 16388.29) < 0.01);
    // No growth and no inflation: the tax never moves.
    assert.equal(projectedLandTaxByProperty(10, 0, 0).p1, 8100);
  });
});

test("projected land tax aggregates a state's properties before applying the threshold", () => {
  withProperties([
    { id: "p1", what: "A", kind: "IP", state: "NSW", landValue: 700000 },
    { id: "p2", what: "B", kind: "IP", state: "NSW", landValue: 700000 }
  ], () => {
    // Each $700,000 block owes nothing alone; together the $1,400,000 combined value owes
    // $100 + 1.6% of $325,000 = $5,300, split evenly — and the split follows the values as
    // they grow, so in year 5 each owes half the tax on the grown combined value.
    var y5 = projectedLandTaxByProperty(5, 5, 3);
    assert.ok(Math.abs(y5.p1 - y5.p2) < 1e-9, "equal values, equal shares");
    assert.ok(Math.abs((y5.p1 + y5.p2) - (100 + 0.016 * (1400000 * (Math.pow(1.05, 3) + Math.pow(1.05, 4) + Math.pow(1.05, 5)) / 3 - 1075000)) / Math.pow(1.03, 5)) < 0.01);
  });
});

test("the full projection charges each year's land tax when dated rows stay the same", () => {
  const previous = state;
  const next = defaultState();
  next.properties = [{ id:"p1", what:"A", kind:"IP", state:"NSW", landValue:1575000, value:0,
    income:[], expenses:[], loans:[], pmFee:{ percent:0, flat:0 } }];
  Object.assign(next.projection,{ propertyAppreciationRate:5, investReturnRate:0, inflationRate:0, realTerms:false });
  setState(next);
  try {
    recalcComputedItems();
    const cache = {};
    const points = computeNetWorthSeries(state.baselineScenario,5,{ cache });
    for(const year of [1,2,5]){
      const expected = projectedLandTaxByProperty(year,5,0).p1;
      assert.ok(Math.abs(points[year-1].y - points[year].y - expected) < 0.01);
    }
    assert.deepEqual(computeNetWorthSeries(state.baselineScenario,5,{ cache }),points);
  } finally { setState(previous); }
});

test("projected land tax reassesses the remaining properties after a sale", () => {
  const previous = state;
  const next = defaultState();
  const scenario = next.baselineScenario;
  next.properties = ["p1","p2"].map(id => ({ id, kind:"IP", state:"NSW", landValue:700000, value:0,
    income:[], expenses:[], loans:[], pmFee:{ percent:0, flat:0 } }));
  next.scenarioChanges = { [scenario]:[{ id:"sell", kind:"sell", propertyId:"p1", fromYear:1, sellingCostsPct:0 }] };
  Object.assign(next.projection,{ propertyAppreciationRate:0, investReturnRate:0, inflationRate:0, realTerms:false });
  setState(next);
  try{
    recalcComputedItems();
    const points = computeNetWorthSeries(scenario,3);
    assert.ok(Math.abs(points[0].y - points[1].y - 5300) < 0.01);
    assert.ok(Math.abs(points[1].y - points[2].y) < 0.01);
    assert.ok(Math.abs(points[2].y - points[3].y) < 0.01);
  }finally{ setState(previous); }
});
