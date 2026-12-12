import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { state } from "../src/state.js";
import { computePersonTax } from "../src/calc/tax.js";

// ---------------- The take-home waterfall adds up (v2.88.0) ----------------
//
// The bar on the Tax & super card answers one question — everything that came in, and where it
// went — so the segments have to be exhaustive or the answer is a lie. They weren't: the Medicare
// levy surcharge (v2.82.0) and the HELP repayment (v2.81.0) both come out of take-home and neither
// was ever added to the segment list, so the bar left $18,350 of a $161,900 salary unaccounted for.
// Quietly wrong for five versions, on the most-read figure in the app.
//
// components/income.js can't be imported here (it touches the DOM at module scope), so this pins
// the identity against the same arithmetic the renderer uses, plus a source check that the segment
// list still carries every deduction computePersonTax can produce.

function withPerson(rows, settings, body, extra){
  var s = { income: state.income, tax: state.tax, properties: state.properties, assets: state.assets };
  state.income = rows;
  state.tax = Object.assign({ sgRate: 12, settings: settings || {}, privateHospitalCover: false, familyThresholds: false }, (extra || {}).tax || {});
  state.properties = [];
  state.assets = (extra || {}).assets || [];
  try { body(); }
  finally { state.income = s.income; state.tax = s.tax; state.properties = s.properties; state.assets = s.assets; }
}
function grossRow(person, amount){
  return { what: person + " salary", person: person, incomeType: "Gross", amount: amount, freq: "Yearly",
           superMode: "On top", sacrificeMode: "none" };
}
// Mirrors taxWaterfallValues()/taxWaterfallTotal() in components/income.js — including the
// income-tax segment going net of offsets, so an offset isn't counted
// once in the tax slice and once in the take-home it raises. The fund and FITO pieces and the
// PHI rebate adjustment all live inside the take-home segment (TX-3), so the total has to
// carry them too: the fund cash and credits are money in, FITO is tax the fund already paid,
// and the rebate adjustment is money the household has to pay back.
function segments(r){
  return {
    nettakehome: Math.max(0, r.netTakeHome),
    incometax: Math.max(0, r.incomeTax - (r.litoApplied || 0) - (r.excessSuperOffset || 0)),
    medicare: Math.max(0, r.medicare),
    surcharge: Math.max(0, r.medicareSurcharge || 0),
    help: Math.max(0, r.helpRepayment || 0),
    sacrifice: Math.max(0, r.sacrifice)
  };
}
function segmentSum(r){
  var v = segments(r);
  return Object.keys(v).reduce(function(s, k){ return s + v[k]; }, 0);
}
function total(r){
  return Math.max(0, r.gross) + Math.max(0, r.dividendCash || 0) + Math.max(0, r.frankingCredit || 0)
    + Math.max(0, (r.funds && r.funds.cash) || 0) + Math.max(0, r.fundFrankingCredit || 0) + Math.max(0, r.fito || 0)
    - (r.phiAdjustment || 0);
}

test("the segments account for every dollar of a plain salary", function(){
  withPerson([grossRow("Sam", 120000)], {}, function(){
    var r = computePersonTax("Sam");
    assert.ok(Math.abs(segmentSum(r) - total(r)) < 0.01,
      "segments " + segmentSum(r) + " vs total " + total(r));
  });
});

test("...with a HELP debt", function(){
  // The exact case that was wrong: a $20k repayment vanished from the breakdown entirely.
  withPerson([grossRow("Sam", 200000)], { Sam: { superSacrificeAnnual: 0, concessionalCap: 30000, carryForward: 0, helpBalance: 60000 } }, function(){
    var r = computePersonTax("Sam");
    assert.ok(r.helpRepayment > 19000, "sanity: a real repayment");
    assert.ok(Math.abs(segmentSum(r) - total(r)) < 0.01,
      "unexplained " + (total(r) - segmentSum(r)));
  });
});

test("...and with a low income, where LITO is doing real work", function(){
  // $30,000 in FY25/26: income tax $1,888, Medicare levy $198.90, LITO $700. Without the
  // income-tax segment going net of the offset, the segments would exceed the total by
  // exactly the $700 — the offset counted once in the tax slice and once in the take-home
  // it raises.
  withPerson([grossRow("Sam", 30000)], {}, function(){
    var r = computePersonTax("Sam", { fy: 2025 });
    assert.equal(r.litoApplied, 700);
    assert.ok(Math.abs(segmentSum(r) - total(r)) < 0.01,
      "unexplained " + (total(r) - segmentSum(r)));
  });
});

test("...with the Medicare levy surcharge", function(){
  withPerson([grossRow("Sam", 150000)], {}, function(){
    state.tax.privateHospitalCover = false;
    var r = computePersonTax("Sam");
    assert.ok(r.medicareSurcharge > 0, "sanity: a real surcharge");
    assert.ok(Math.abs(segmentSum(r) - total(r)) < 0.01);
  });
});

test("...with salary sacrifice, a surcharge and a HELP debt at once", function(){
  withPerson([grossRow("Sam", 220000)], { Sam: { superSacrificeAnnual: 15000, concessionalCap: 30000, carryForward: 0, helpBalance: 80000 } }, function(){
    var r = computePersonTax("Sam");
    assert.ok(r.sacrifice > 0 && r.medicareSurcharge > 0 && r.helpRepayment > 0);
    assert.equal(r.excessSuperOffset, 1710);
    assert.ok(Math.abs(segmentSum(r) - total(r)) < 0.01);
  });
});

test("...and with dividends, where the total includes the cash and the credit", function(){
  withPerson([grossRow("Sam", 100000)], {}, function(){
    state.assets = [{ category: "Shares", person: "Sam", quantity: 10000, price: 10, dividendPerUnit: 0.7, frankedPct: 100 }];
    var r = computePersonTax("Sam");
    assert.equal(r.dividendCash, 7000);
    assert.ok(Math.abs(segmentSum(r) - total(r)) < 0.01,
      "net take-home carries the dividend cash, so the total has to as well");
  });
});

test("...and with a fund statement, where the total includes the cash, credits and FITO", function(){
  // TX-3: the fund's $1,800 cash, $214 franking credit and $45 FITO all land in take-home,
  // so without them in the total the bar fell $2,059 short of the $125,659 it claimed.
  withPerson([grossRow("Alex", 123600)], {}, function(){
    var r = computePersonTax("Alex");
    assert.equal(r.funds.cash, 1800);
    assert.equal(r.fundIncome, 2014, "13U + 13C + 13Q + 20M");
    assert.ok(Math.abs(segmentSum(r) - total(r)) < 0.01,
      "unexplained " + (total(r) - segmentSum(r)));
  }, { assets: [{ category: "Shares", what: "VAS", person: "Alex", quantity: 1000, price: 100,
    taxStatements: [{ fy: 2026, u13: 1000, c13: 500, q13: 214, m20: 300, o20: 45, cash: 1800 }] }] });
});

test("...and with a PHI rebate adjustment, where the total is reduced by it", function(){
  // TX-3: the adjustment is taken out of take-home, so the total has to lose it too —
  // without that it overstated the bar by the $321.56 the household owes back.
  withPerson([grossRow("Sam", 120000)], {}, function(){
    var r = computePersonTax("Sam");
    assert.equal(r.phiAdjustment, 321.56);
    assert.ok(Math.abs(segmentSum(r) - total(r)) < 0.01,
      "unexplained " + (total(r) - segmentSum(r)));
  }, { tax: { privateHospitalCover: true, phiPremiums: 4000, phiTierClaimed: 0, familyThresholds: false } });
});

test("the segment list still names every deduction computePersonTax produces", function(){
  // A source-level guard, for the same reason tests/asset-urls.test.js is one: the failure mode is
  // somebody adding a deduction to the tax chain and not to this list, which no runtime assertion
  // in a DOM-free test can catch.
  var src = readFileSync(new URL("../src/components/income.js", import.meta.url), "utf8");
  var block = /var TAX_WATERFALL_SEGMENTS = \[[\s\S]*?\];/.exec(src);
  assert.ok(block, "TAX_WATERFALL_SEGMENTS should still be a literal list");
  ["nettakehome", "incometax", "medicare", "surcharge", "help", "sacrifice"].forEach(function(key){
    assert.match(block[0], new RegExp('key: "' + key + '"'), "missing segment: " + key);
  });
});

test("no two waterfall segments share a colour", function(){
  // series-color-5 (#008300) sat next to series-color-2 (#1baf7a) in the bar for one version:
  // two greens, telling Medicare levy apart from a HELP repayment by eye. Nothing about the
  // rendered output would fail without this — the bar draws perfectly well in one colour.
  var src = readFileSync(new URL("../src/components/income.js", import.meta.url), "utf8");
  var block = /var TAX_WATERFALL_SEGMENTS = \[[\s\S]*?\];/.exec(src)[0];
  var classes = block.match(/colorClass: "series-color-\d"/g) || [];
  assert.equal(classes.length, 6, "expected one colorClass per segment");
  assert.equal(new Set(classes).size, classes.length, "duplicate colour: " + classes.join(", "));
});

test("every segment carries a short legend label that fits a 118px column", function(){
  // The legend is a 118px-minimum auto-fit grid so it can hold two columns at 360px. `label` is
  // the bar's tooltip and can stay long; `short` is what actually gets printed and ellipsised.
  var src = readFileSync(new URL("../src/components/income.js", import.meta.url), "utf8");
  var block = /var TAX_WATERFALL_SEGMENTS = \[[\s\S]*?\];/.exec(src)[0];
  var shorts = (block.match(/short: "([^"]*)"/g) || []).map(function(s){ return s.slice(8, -1); });
  assert.equal(shorts.length, 6, "every segment needs a `short`");
  shorts.forEach(function(s){
    // ~13 chars is what 118px holds at the legend's 10.5px uppercase with .04em tracking.
    assert.ok(s.length <= 13, '"' + s + '" is too long for the legend column');
  });
});
