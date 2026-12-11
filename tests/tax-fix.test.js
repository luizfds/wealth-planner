import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state, migrateState } from "../src/state.js";
import {
  computePersonTax, phiRebateAdjustment, mlsThresholds, mlsTierFor, wfhRateForFy,
  setDeductibleItemsProvider
} from "../src/calc/tax.js";
import { juneMoves, nextBillDate } from "../src/calc/junemoves.js";
import { taxYearRecord, personYear } from "../src/calc/taxyear.js";

// Regression tests for the remaining-pages Tax findings (TX-1, TX-2, TX-4, TX-7, TX-8,
// TX-9, TX-10, TX-11). TX-3's waterfall identity lives in tests/tax-waterfall.test.js;
// TX-5/TX-6 belong to the franking worker. Figures are pinned to FY26/27 (fy 2026) by
// passing { fy: 2026 } so they don't drift when the clock moves into FY27/28.
function grossRow(person, amount){
  return { what: person + " salary", person: person, incomeType: "Gross", amount: amount, freq: "Yearly",
           superMode: "On top", sacrificeMode: "none" };
}
function withHousehold(opts, body){
  var saved = { income: state.income, tax: state.tax, properties: state.properties, assets: state.assets, taxYears: state.taxYears };
  state.income = opts.income || [];
  state.tax = Object.assign({ sgRate: 12, settings: {}, privateHospitalCover: false, familyThresholds: false, phiPremiums: 0, medicareDependentChildren: 0 }, opts.tax || {});
  state.properties = opts.properties || [];
  state.assets = opts.assets || [];
  if(opts.taxYears !== undefined) state.taxYears = opts.taxYears;
  if(opts.deductibleItems) setDeductibleItemsProvider(function(){ return opts.deductibleItems; });
  try { body(); }
  finally {
    setDeductibleItemsProvider(null);
    state.income = saved.income; state.tax = saved.tax; state.properties = saved.properties;
    state.assets = saved.assets; state.taxYears = saved.taxYears;
  }
}

// ---------------- TX-1: PHI rebate with family thresholds off ----------------
test("TX-1: with family thresholds off, each person is tested on their own income", function(){
  withHousehold({ income: [grossRow("Alex", 118000), grossRow("Sam", 80000)],
    tax: { privateHospitalCover: true, phiPremiums: 4000, phiTierClaimed: 0, familyThresholds: false } }, function(){
    // Alex's own $118,000 is Tier 1 (single $105,001–$123,000); Sam's $80,000 is base tier.
    // $4,000 x (24.118% base − 16.079% Tier 1) = $321.56 — charged to Alex alone, not to both.
    assert.equal(phiRebateAdjustment({ fy: 2026, person: "Alex" }).adjustment, 321.56);
    assert.equal(phiRebateAdjustment({ fy: 2026, person: "Sam" }).adjustment, 0);
    assert.equal(computePersonTax("Alex", { fy: 2026 }).phiAdjustment, 321.56);
    assert.equal(computePersonTax("Sam", { fy: 2026 }).phiAdjustment, 0);
    // The household total is $321.56, not the $1,929.44 two full household figures came to.
    assert.equal(phiRebateAdjustment({ fy: 2026 }).adjustment, 321.56);
  });
});

test("TX-1: with family thresholds on, the combined income is tested once and split", function(){
  withHousehold({ income: [grossRow("Alex", 118000), grossRow("Sam", 80000)],
    tax: { privateHospitalCover: true, phiPremiums: 4000, phiTierClaimed: 0, familyThresholds: true } }, function(){
    // Combined $198,000 is under the $210,000 family base tier: no adjustment at all.
    assert.equal(phiRebateAdjustment({ fy: 2026 }).adjustment, 0);
    assert.equal(computePersonTax("Alex", { fy: 2026 }).phiAdjustment, 0);
    assert.equal(computePersonTax("Sam", { fy: 2026 }).phiAdjustment, 0);
  });
});

// ---------------- TX-2: the $1,000 standard deduction, from 2026–27 ----------------
test("TX-2: a wage earner with no work claims gets the $1,000 standard deduction", function(){
  withHousehold({ income: [grossRow("Sam", 100000)] }, function(){
    var r = computePersonTax("Sam", { fy: 2026 });
    assert.equal(r.standardDeduction, 1000);
    assert.equal(r.workRelatedItemised, 0);
    assert.equal(r.deductions, 1000);
    assert.equal(r.taxable, 99000);
    // 30% income tax + 2% Medicare on the $1,000: $320 less tax than without it.
    assert.equal(r.totalTax, 22200);
    assert.equal(r.netTakeHome, 77800);
  });
});

test("TX-2: work claims below $1,000 are topped up dollar for dollar, not stacked", function(){
  withHousehold({ income: [grossRow("Sam", 100000)],
    tax: { settings: { Sam: { wfhHours: { 2026: 1000 } } } } }, function(){
    var r = computePersonTax("Sam", { fy: 2026 });
    assert.equal(r.wfh.amount, 700, "1,000 WFH hours at 70c");
    assert.equal(r.workRelatedItemised, 700);
    assert.equal(r.standardDeduction, 300);
    assert.equal(r.deductions, 1000, "the $700 claim adds nothing on top of the $1,000 floor");
    assert.equal(r.taxable, 99000);
  });
});

test("TX-2: work claims above $1,000 itemise in full, with no top-up", function(){
  withHousehold({ income: [grossRow("Sam", 100000)],
    deductibleItems: [{ what: "Tools", amount: 1500, freq: "Yearly", deductible: true, deductiblePerson: "Sam" }] }, function(){
    var r = computePersonTax("Sam", { fy: 2026 });
    assert.equal(r.workRelatedItemised, 1500);
    assert.equal(r.standardDeduction, 0);
    assert.equal(r.deductions, 1500);
    assert.equal(r.taxable, 98500);
  });
});

test("TX-2: gifts, tax affairs and income protection do not count against the floor", function(){
  withHousehold({ income: [grossRow("Sam", 100000)],
    deductibleItems: [{ what: "Tax agent fee", amount: 800, freq: "Yearly", deductible: true, deductiblePerson: "Sam", deductionLabel: "D10" }] }, function(){
    var r = computePersonTax("Sam", { fy: 2026 });
    assert.equal(r.workRelatedItemised, 0);
    assert.equal(r.standardDeduction, 1000);
    assert.equal(r.deductions, 1800, "$800 itemised plus the $1,000 floor");
  });
});

test("TX-2: no standard deduction before 2026–27, and none without labour income", function(){
  withHousehold({ income: [grossRow("Sam", 100000)] }, function(){
    var r25 = computePersonTax("Sam", { fy: 2025 });
    assert.equal(r25.standardDeduction, 0);
    assert.equal(r25.taxable, 100000);
  });
  withHousehold({ income: [grossRow("Sam", 600)] }, function(){
    // The floor is capped at the labour income itself.
    assert.equal(computePersonTax("Sam", { fy: 2026 }).standardDeduction, 600);
  });
  withHousehold({ income: [grossRow("Sam", 0)],
    assets: [{ category: "Shares", person: "Sam", quantity: 10000, price: 10, dividendPerUnit: 0.7, frankedPct: 100 }] }, function(){
    assert.equal(computePersonTax("Sam", { fy: 2026 }).standardDeduction, 0, "dividends alone earn no standard deduction");
  });
});

// ---------------- TX-4: the Breakdown flip reconciles to net take-home ----------------
function breakdownRows(html){
  return [...html.matchAll(/<span class="rb-label">([^<]*)<\/span><span class="rb-value">([^<]*)<\/span>/g)]
    .map(function(m){
      var v = m[2].replace("/yr", "").replace("/mo", "").replace(/[$,]/g, "").replace("−", "-").replace("+", "");
      // Labels are HTML-escaped in the output ("Dividends & fund income..." reads "&amp;").
      return { label: m[1].replace(/&amp;/g, "&"), value: Number(v) };
    });
}
test("TX-4: the breakdown rows from taxable income sum to the net take-home", async function(){
  const { personBreakdownHtml } = await import("../src/components/income.js");
  withHousehold({ income: [grossRow("Sam", 120000)] }, function(){
    var r = computePersonTax("Sam");
    var rows = breakdownRows(personBreakdownHtml("Sam"));
    var taxableAt = rows.findIndex(function(x){ return x.label === "Taxable income"; });
    var takeHomeAt = rows.findIndex(function(x){ return x.label === "Net take-home"; });
    assert.ok(taxableAt >= 0 && takeHomeAt > taxableAt, "both rows present");
    var sum = rows[taxableAt].value + rows.slice(taxableAt + 1, takeHomeAt).reduce(function(s, x){ return s + x.value; }, 0);
    assert.ok(Math.abs(sum - rows[takeHomeAt].value) < 0.01,
      "rows sum to " + sum + " but take-home is " + rows[takeHomeAt].value + ": " + JSON.stringify(rows));
    assert.ok(Math.abs(rows[takeHomeAt].value - r.netTakeHome) < 0.01);
    assert.ok(rows.some(function(x){ return x.label === "Medicare levy surcharge"; }), "surcharge row shown");
  });
});

test("TX-4: ...with dividends, HELP, a PHI adjustment and fund cash, the credit rows appear", async function(){
  const { personBreakdownHtml } = await import("../src/components/income.js");
  withHousehold({ income: [grossRow("Sam", 120000)],
    tax: { privateHospitalCover: true, phiPremiums: 4000, phiTierClaimed: 0, familyThresholds: false,
           settings: { Sam: { helpBalance: 60000 } } },
    assets: [{ category: "Shares", person: "Sam", quantity: 10000, price: 10, dividendPerUnit: 0.7, frankedPct: 100 }] }, function(){
    var r = computePersonTax("Sam");
    assert.ok(r.frankingCredit > 0 && r.helpRepayment > 0 && r.phiAdjustment > 0, "sanity: all three present");
    var rows = breakdownRows(personBreakdownHtml("Sam"));
    var taxableAt = rows.findIndex(function(x){ return x.label === "Taxable income"; });
    var takeHomeAt = rows.findIndex(function(x){ return x.label === "Net take-home"; });
    var sum = rows[taxableAt].value + rows.slice(taxableAt + 1, takeHomeAt).reduce(function(s, x){ return s + x.value; }, 0);
    assert.ok(Math.abs(sum - rows[takeHomeAt].value) < 0.01,
      "rows sum to " + sum + " but take-home is " + rows[takeHomeAt].value);
    ["HELP/HECS repayment", "Franking credits", "Private health rebate adjustment", "Dividends & fund income above the cash received"]
      .forEach(function(label){
        assert.ok(rows.some(function(x){ return x.label === label; }), "missing row: " + label);
      });
  });
});

// ---------------- TX-7: June prepay is one bill, decided by its next date ----------------
function prepayMoves(person, today){
  return juneMoves(person, today).moves.filter(function(m){ return m.kind === "prepay"; });
}
test("TX-7: a quarterly line is priced on one quarter, not the year", function(){
  withHousehold({ income: [grossRow("Alex", 120000)],
    deductibleItems: [{ what: "Professional journals", amount: 140, freq: "Quarterly", dueMonth: 8, deductible: true, deductiblePerson: "Alex" }] }, function(){
    // The line's own $560 a year is already in this year's claims, so the $1,000 floor
    // absorbs the $140 bill entirely: no move at all, not a $179 one.
    assert.deepEqual(prepayMoves("Alex", "2027-05-15"), []);
  });
  withHousehold({ income: [grossRow("Alex", 120000)],
    deductibleItems: [
      { what: "Professional journals", amount: 140, freq: "Quarterly", dueMonth: 8, deductible: true, deductiblePerson: "Alex" },
      // Due in June, so its next bill is this June already — not a prepay candidate itself.
      { what: "Tools", amount: 1500, freq: "Yearly", dueMonth: 6, deductible: true, deductiblePerson: "Alex" }
    ] }, function(){
    // With $1,500 of other work claims the floor is already beaten: the $140 bill saves
    // $140 x 32% = $44.80, not $560 x 32% = $179.
    var moves = prepayMoves("Alex", "2027-05-15");
    assert.equal(moves.length, 1);
    assert.equal(moves[0].amount, 140);
    assert.equal(moves[0].saves, 45);
  });
});

test("TX-7: candidacy follows the next bill after today, not the due month alone", function(){
  assert.equal(nextBillDate({ dueMonth: 3, freq: "Yearly" }, "2027-05-15"), "2028-03-01");
  assert.equal(nextBillDate({ dueMonth: 8, freq: "Quarterly" }, "2027-05-15"), "2027-08-01");
  assert.equal(nextBillDate({ dueMonth: 2, freq: "Half-yearly" }, "2027-05-15"), "2027-08-01");
  assert.equal(nextBillDate({ dueMonth: 6, freq: "Yearly" }, "2027-05-15"), "2027-06-01");
  assert.equal(nextBillDate({ freq: "Yearly" }, "2027-05-15"), null, "no due month, no date to decide from");
  withHousehold({ income: [grossRow("Alex", 120000)],
    deductibleItems: [
      { what: "Yearly licence (Mar)", amount: 600, freq: "Yearly", dueMonth: 3, deductible: true, deductiblePerson: "Alex" },
      { what: "Yearly licence (Sep)", amount: 600, freq: "Yearly", dueMonth: 9, deductible: true, deductiblePerson: "Alex" },
      { what: "Half-yearly fee (Feb)", amount: 500, freq: "Half-yearly", dueMonth: 2, deductible: true, deductiblePerson: "Alex" },
      { what: "Yearly licence (Jun)", amount: 600, freq: "Yearly", dueMonth: 6, deductible: true, deductiblePerson: "Alex" },
      { what: "No due month", amount: 600, freq: "Yearly", deductible: true, deductiblePerson: "Alex" }
    ] }, function(){
    var moves = prepayMoves("Alex", "2027-05-15");
    var titles = moves.map(function(m){ return m.title; });
    assert.ok(titles.some(function(t){ return t.includes("(Mar)"); }), "a March yearly line's next bill is next March: offered");
    assert.ok(titles.some(function(t){ return t.includes("(Sep)"); }), "a September yearly line's next bill is next September: offered");
    assert.ok(titles.some(function(t){ return t.includes("(Feb)"); }), "a February half-yearly line's next bill is August: offered");
    assert.ok(!titles.some(function(t){ return t.includes("(Jun)"); }), "a June yearly line's next bill is this June, already this year: not offered");
    assert.ok(titles.some(function(t){ return t.includes("No due month"); }), "no due month: offered, as before");
    var mar = moves.find(function(m){ return m.title.includes("(Mar)"); });
    assert.equal(mar.amount, 600);
    assert.equal(mar.saves, 192);
    var feb = moves.find(function(m){ return m.title.includes("(Feb)"); });
    assert.equal(feb.amount, 500, "one half-year, not the $1,000 year");
    assert.equal(feb.saves, 160);
  });
});

test("TX-7: the standard deduction absorbs a prepay bill below what's left of it", function(){
  withHousehold({ income: [grossRow("Alex", 120000)],
    deductibleItems: [{ what: "Yearly licence (Mar)", amount: 600, freq: "Yearly", dueMonth: 3, deductible: true, deductiblePerson: "Alex" }] }, function(){
    // The year's own $600 claim leaves $400 of the floor: only $200 of the $600 bill
    // adds to this year's deductions, saving $200 x 32% = $64.
    var moves = prepayMoves("Alex", "2027-05-15");
    assert.equal(moves.length, 1);
    assert.equal(moves[0].amount, 600);
    assert.equal(moves[0].saves, 64);
  });
});

// ---------------- TX-8: MLS/PHI family thresholds count dependent children ----------------
test("TX-8: family thresholds rise $1,500 per dependent child after the first", function(){
  withHousehold({ income: [grossRow("Alex", 120000)],
    tax: { familyThresholds: true, medicareDependentChildren: 3 } }, function(){
    assert.deepEqual(mlsThresholds(true, 2026).map(function(t){ return t.from; }), [0, 213000, 249000, 331000]);
    assert.equal(mlsTierFor(211000, true, 2026).label, "Base tier", "$211,000 is under the $213,000 base with three children");
  });
  withHousehold({ income: [grossRow("Alex", 120000)],
    tax: { familyThresholds: true, medicareDependentChildren: 1 } }, function(){
    assert.deepEqual(mlsThresholds(true, 2026).map(function(t){ return t.from; }), [0, 210000, 246000, 328000]);
    assert.equal(mlsTierFor(211000, true, 2026).label, "Tier 1", "one child adds nothing");
  });
  withHousehold({ income: [grossRow("Alex", 120000)],
    tax: { familyThresholds: false, medicareDependentChildren: 3 } }, function(){
    assert.deepEqual(mlsThresholds(false, 2026).map(function(t){ return t.from; }), [0, 105000, 123000, 164000]);
  });
});

// ---------------- TX-9: Returns opens on the year being lodged, in season ----------------
// Pinned to FY26/27 as the running year, the way lodgement.test.js pins 2026 dates:
// the in-season case only reads as "the year being lodged" while the header period is
// the running year.
test("TX-9: Returns defaults to the last complete year in lodgement season", async function(){
  const { taxYearSelected } = await import("../src/components/taxyear.js");
  const { currentTaxFy } = await import("../src/calc/tax.js");
  assert.equal(taxYearSelected("2026-08-15"), 2025, "mid-August: FY25/26 is being lodged");
  assert.equal(taxYearSelected("2026-10-31"), 2025, "31 October: still the year being lodged");
  assert.equal(taxYearSelected("2026-12-12"), currentTaxFy(), "December: back to the running year");
  assert.equal(taxYearSelected("2027-05-15"), currentTaxFy(), "May: the running year, not last year's return");
});

// ---------------- TX-10: the FY26/27 WFH rate is the ongoing 70c, not assumed ----------------
test("TX-10: the 70c fixed rate is recorded for FY26/27, not borrowed", function(){
  assert.deepEqual(wfhRateForFy(2026), { rate: 0.70, assumed: false });
  assert.deepEqual(wfhRateForFy(2025), { rate: 0.70, assumed: false });
  assert.deepEqual(wfhRateForFy(2030), { rate: 0.70, assumed: true }, "a year past the table still borrows, and says so");
});

// ---------------- TX-11: evidence ticks keyed by the statement row's id ----------------
test("TX-11: deleting a statement does not move its tick to the next one", async function(){
  const { evidenceItems } = await import("../src/components/taxyear.js");
  withHousehold({ income: [grossRow("Alex", 120000)], taxYears: {} }, function(){
    var py = personYear(2025, "Alex", true);
    py.incomeStatements.push({ id: "is-first", payer: "Employer A", gross: 50000, allowances: 0, withheld: 10000, resc: 0, rfba: 0 });
    py.incomeStatements.push({ id: "is-second", payer: "Employer B", gross: 60000, allowances: 0, withheld: 12000, resc: 0, rfba: 0 });
    var rec = taxYearRecord(2025, true);
    rec.evidence["Alex:is:is-second"] = true;
    var before = evidenceItems(2025).filter(function(i){ return i.key.startsWith("Alex:is:"); });
    assert.deepEqual(before.map(function(i){ return i.key; }), ["Alex:is:is-first", "Alex:is:is-second"]);
    assert.equal(rec.evidence["Alex:is:is-second"], true);
    // Delete the first statement: the second keeps its tick, under its own id.
    py.incomeStatements.splice(0, 1);
    var after = evidenceItems(2025).filter(function(i){ return i.key.startsWith("Alex:is:"); });
    assert.deepEqual(after.map(function(i){ return i.key; }), ["Alex:is:is-second"]);
    assert.equal(rec.evidence["Alex:is:is-second"], true, "the tick stays with Employer B's statement");
    assert.equal(rec.evidence["Alex:is:is-first"], undefined);
  });
});

test("TX-11: rows saved without ids get one, and their ticks move to the id key", function(){
  var savedTaxYears = state.taxYears;
  try {
    state.taxYears = { 2025: { people: { Alex: { incomeStatements: [
      { payer: "Employer A", gross: 50000, allowances: 0, withheld: 10000, resc: 0, rfba: 0 },
      { payer: "Employer B", gross: 60000, allowances: 0, withheld: 12000, resc: 0, rfba: 0 }
    ], interest: [], deductions: [] } },
      evidence: { "Alex:is:1": true }, evidenceReceipts: { "Alex:is:1": [{ id: "r1", name: "Receipt" }] } } };
    migrateState(state);
    var rows = state.taxYears[2025].people.Alex.incomeStatements;
    assert.ok(rows[0].id && rows[1].id && rows[0].id !== rows[1].id, "both rows gain distinct ids");
    assert.equal(state.taxYears[2025].evidence["Alex:is:" + rows[1].id], true, "the tick moves to the id key");
    assert.equal(state.taxYears[2025].evidence["Alex:is:1"], undefined, "the index key is gone");
    assert.deepEqual(state.taxYears[2025].evidenceReceipts["Alex:is:" + rows[1].id], [{ id: "r1", name: "Receipt" }], "the attached receipt moves too");
  } finally { state.taxYears = savedTaxYears; }
});
