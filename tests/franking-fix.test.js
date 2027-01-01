import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state, setState, migrateState } from "../src/state.js";
import { demoHousehold } from "../src/calc/demo.js";
import { recalcComputedItems } from "../src/calc/engine.js";
import { distributionsAhead } from "../src/calc/investreturn.js";
import { unitsOn } from "../src/calc/pricesheet.js";
import { toAudAmount } from "../src/calc/engine.js";
import { unattributedShareHoldings } from "../src/calc/tax.js";
import { personYear } from "../src/calc/taxyear.js";
import { propertyReturnsReport } from "../src/calc/reports.js";
import { savingsVsOffset } from "../src/calc/savingsoffset.js";
import { propertyReturns } from "../src/calc/assetreports.js";
import { distributionsAheadCardHtml, shareHoldings } from "../src/components/investreturn.js";
import { worksheetLines, unattributedHoldingsWorksheetHtml } from "../src/components/taxyear.js";
import { unattributedHoldingsNoteHtml } from "../src/components/income.js";

// One consistent treatment, pinned here (IN-2, TX-5, TX-6, RP-4): a franking credit is never
// cash. It is shown separately from cash, counted in taxable income grossed up and taken off
// the tax bill as a refundable offset (the FITO likewise, non-refundable), a deductible dollar
// is valued at the levy-inclusive marginal rate, and a holding carrying money that no return
// claims is warned about, never silently dropped.
var TODAY = "2026-12-12";
function withDemo(fn){
  var keep = state;
  try {
    setState(migrateState(demoHousehold(TODAY)));
    recalcComputedItems();
    fn();
  } finally { setState(keep); }
}
if(typeof globalThis.document === "undefined") globalThis.document = { getElementById: function(){ return null; } };
function wsLine(ws, label){ return ws.lines.find(function(l){ return l.label === label; }); }

test("IN-2: distributions ahead splits cash from franking credits — $1,044 cash, $265.20 credits", function(){
  withDemo(function(){
    var ahead = distributionsAhead(shareHoldings(), TODAY, unitsOn, toAudAmount);
    var cash = ahead.reduce(function(s, m){ return s + m.cash; }, 0);
    var credit = ahead.reduce(function(s, m){ return s + m.credit; }, 0);
    var total = ahead.reduce(function(s, m){ return s + m.total; }, 0);
    assert.equal(cash, 1044);
    assert.equal(credit, 265.2);
    assert.equal(total, 1309.2);
    assert.deepEqual(ahead.map(function(m){ return [m.month, m.cash, m.credit]; }),
      [["2026-12", 301, 66.3], ["2027-03", 221, 66.3], ["2027-06", 301, 66.3], ["2027-09", 221, 66.3]]);
    var html = distributionsAheadCardHtml(TODAY);
    assert.match(html, /about <b>\$1,044<\/b> cash \+ <b>\$265<\/b> franking credits/);
    assert.match(html, /Dec 2026[\s\S]*\$301 <small>\+ \$66 credits<\/small>/);
    assert.match(html, /Franking credits aren.t cash/);
    assert.doesNotMatch(html, /about <b>\$1,309<\/b>/);
  });
});

test("TX-5: the Returns worksheet lists franking credits, so its lines reconcile to the refund", function(){
  withDemo(function(){
    var vas = state.assets.find(function(a){ return a.what && a.what.indexOf("Vanguard") === 0; });
    vas.person = "Alex";
    var py = personYear(2025, "Alex", true);
    py.incomeStatements.push({ id: "is1", payer: "Employer", gross: 110000, allowances: 0, withheld: 28000, resc: 0, rfba: 0 });
    var ws = worksheetLines("Alex", 2025);
    // FY25 window payouts on VAS: $544 cash + $163.20 credit.
    assert.equal(wsLine(ws, "Franking credits").value, -163.2);
    var r = ws.result;
    assert.equal(r.refund, 2329.09);
    // Reconcile from the lines shown: withheld less the tax line, plus the credit line.
    var taxLine = wsLine(ws, "Income tax + Medicare levy + surcharge").value;
    var fromLines = Math.round((28000 - taxLine - wsLine(ws, "Franking credits").value) * 100) / 100;
    assert.equal(fromLines, r.refund);
  });
});

test("TX-5: the worksheet lists the foreign income tax offset too, from a fund statement", function(){
  withDemo(function(){
    var vas = state.assets.find(function(a){ return a.what && a.what.indexOf("Vanguard") === 0; });
    vas.person = "Alex";
    vas.taxStatements = [{ fy: 2025, units: 260, u13: 1000, c13: 500, q13: 214, h18: 0, discount18: 0, other18: 0,
      e20: 0, m20: 300, o20: 45, cash: 1800, cbIncrease: 0, cbDecrease: 0 }];
    var py = personYear(2025, "Alex", true);
    py.incomeStatements.push({ id: "is1", payer: "Employer", gross: 110000, allowances: 0, withheld: 28000, resc: 0, rfba: 0 });
    var ws = worksheetLines("Alex", 2025);
    assert.equal(wsLine(ws, "Franking credits").value, -214);
    assert.equal(wsLine(ws, "Foreign income tax offset").value, -45);
    var r = ws.result;
    var taxLine = wsLine(ws, "Income tax + Medicare levy + surcharge").value;
    var fromLines = Math.round((28000 - taxLine - wsLine(ws, "Franking credits").value - wsLine(ws, "Foreign income tax offset").value) * 100) / 100;
    assert.equal(fromLines, r.refund);
  });
});

test("TX-6: unattributed holdings are named with the money no return claims — $791 + $198.90", function(t){
  t.mock.timers.enable({ apis:["Date"], now:new Date(2026,11,12,12) });
  withDemo(function(){
    var list = unattributedShareHoldings(TODAY);
    assert.deepEqual(list.map(function(h){ return [h.what, h.cash, h.credit]; }),
      [["Vanguard Australian Shares ETF", 663, 198.9], ["iShares S&P 500 ETF", 128, 0]]);
    var note = unattributedHoldingsNoteHtml();
    assert.match(note, /Vanguard Australian Shares ETF, iShares S&amp;P 500 ETF/);
    assert.match(note, /\$791\.00 cash \+ \$198\.90 franking credits/);
    assert.match(note, /aren.t on either tax return/);
    assert.match(unattributedHoldingsWorksheetHtml(), /Not on this return/);
    // Setting a Person on both holdings clears the warning.
    state.assets.forEach(function(a){ if(a.category === "Shares") a.person = "Alex"; });
    assert.deepEqual(unattributedShareHoldings(TODAY), []);
    assert.equal(unattributedHoldingsNoteHtml(), "");
    assert.equal(unattributedHoldingsWorksheetHtml(), "");
  });
});

test("TX-6: with one tax person an unattributed holding belongs to them, so there is no warning", function(){
  withDemo(function(){
    state.income = (state.income || []).filter(function(i){ return i.person !== "Sam"; });
    assert.deepEqual(unattributedShareHoldings(TODAY), []);
    assert.equal(unattributedHoldingsNoteHtml(), "");
  });
});

test("RP-4: property returns values a deductible dollar at 32% — the levy-inclusive rate the offset comparison uses", function(){
  withDemo(function(){
    var rep = propertyReturnsReport({ today: TODAY });
    var cell = function(label){ return rep.rows.find(function(r){ return r.cells.line === label; }).cells["demo-ip"]; };
    var taxRow = rep.rows.find(function(r){ return String(r.cells.line).indexOf("Tax effect") === 0; });
    assert.match(taxRow.cells.line, /at 32% incl\. Medicare levy/);
    assert.equal(taxRow.cells["demo-ip"], 2974.52);
    assert.equal(cell("Cash after repayments and tax"), 46.94);
    assert.equal(cell("Total return (growth, cash after interest, tax)"), 29046.94);
    // The same 32% in the Year-in-review offset comparison: 6.24% less 32% tax is 4.24% effective.
    var so = savingsVsOffset(TODAY);
    assert.equal(so.offsets[0].effective, 4.24);
    // And the rate the calc itself used, exposed on the result for the report to print.
    var pr = propertyReturns(state.properties, { today: TODAY, rateOf: function(){ return 0.32; } })[0];
    assert.equal(pr.rate, 0.32);
    assert.equal(pr.taxEffect, 2974.52);
  });
});
