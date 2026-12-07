import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { parseTrades, planTrades, applyTrades, tradeDate, cleanCode } from "../src/calc/brokertrades.js";
import { tradesPreviewHtml } from "../src/components/brokertrades.js";

// Broker trade import (v3.91.0), invented trades.
var COMMSEC = 'Date,Reference,Details,Debit($),Credit($),Balance($)\n' +
  '03/02/2025,C1001,B 40 ABC @ 25.500000,1039.95,,-1039.95\n' +
  '17/06/2025,C1002,B 10 ABC @ 27.000000,289.95,,-1329.90\n' +
  '01/07/2025,R1,Direct Credit Interest,,1.20,-1328.70\n' +
  '09/09/2026,C1003,S 15 ABC @ 30.000000,,430.05,-898.65\n';
var GENERIC = 'Trade Date,Symbol,Side,Quantity,Price,Brokerage\n' +
  '2025-03-04T10:01:00Z,XYZ.AX,BUY,12,10.25,3\n' +
  '2025-08-19,XYZ.AX,Buy,8,11.00,3\n' +
  '2026-02-02,XYZ.AX,SELL,-5,12.40,3\n' +
  '2026-02-02,,Deposit,,,\n';

test("dates, codes", function(){
  assert.equal(tradeDate("03/02/2025"), "2025-02-03");
  assert.equal(tradeDate("2025-03-04T10:01:00Z"), "2025-03-04");
  assert.equal(tradeDate("4 Mar 2025"), "2025-03-04");
  assert.equal(cleanCode("ASX:ABC"), "ABC");
  assert.equal(cleanCode("xyz.ax"), "XYZ");
});

// One shared date parser (roadmap item 268): a US file's dates are read month-first
// when the file proves it, and the preview's choice applies to the whole import.
test("a US file's dates are read month-first when the file proves it, and the order can be chosen", function(){
  assert.equal(tradeDate("03/02/2025", "MDY"), "2025-03-02");
  assert.equal(tradeDate("03/02/2025", "DMY"), "2025-02-03");
  assert.equal(tradeDate("31/02/2025"), null);
  // A date with a day over 12 pins the format: 02/13 can only be month-first.
  var us = 'Trade Date,Symbol,Side,Quantity,Price,Brokerage\n' +
    '02/13/2025,XYZ.AX,BUY,12,10.25,3\n' +
    '03/02/2025,XYZ.AX,BUY,8,11.00,3\n';
  var r = parseTrades(us);
  assert.equal(r.dateOrder, "MDY");
  assert.equal(r.dateOrderAmbiguous, false);
  assert.equal(r.trades[0].date, "2025-02-13");
  assert.equal(r.trades[1].date, "2025-03-02");
  // Nothing pins it: the dates could be read either way, so the preview has to ask.
  var amb = 'Trade Date,Symbol,Side,Quantity,Price,Brokerage\n' +
    '03/02/2025,XYZ.AX,BUY,12,10.25,3\n';
  var a = parseTrades(amb);
  assert.equal(a.dateOrder, "DMY");
  assert.equal(a.dateOrderAmbiguous, true);
  assert.equal(a.trades[0].date, "2025-02-03");
  // The preview's choice applies to the whole import, and the choice stays available
  // so it can be flipped back.
  var chosen = parseTrades(amb, { dateOrder: "MDY" });
  assert.equal(chosen.trades[0].date, "2025-03-02");
  assert.equal(chosen.dateOrderAmbiguous, true);
});

test("a decimal comma in a quoted price reads as a decimal point", function(){
  var r = parseTrades('Trade Date,Symbol,Side,Quantity,Price,Brokerage\n' +
    '2025-03-04,XYZ.AX,BUY,12,"10,25",3\n');
  assert.equal(r.trades.length, 1);
  assert.equal(r.trades[0].price, 10.25);
});

// A malformed amount or date is flagged, never silently truncated — and a row that
// simply isn't a trade (a deposit, a footer) is still just skipped, not listed.
test("a malformed amount or date is flagged with its row, and a non-trade row is just skipped", function(){
  var bad = 'Trade Date,Symbol,Side,Quantity,Price,Brokerage\n' +
    '2025-03-04,XYZ.AX,BUY,12,12.3.4,3\n' +
    '2025-03-05,XYZ.AX,BUY,8,11.00,3\n' +
    '2025-03-06,,Deposit,,,\n' +
    '31/02/2025,XYZ.AX,BUY,8,11.00,3\n';
  var r = parseTrades(bad);
  assert.equal(r.trades.length, 1);
  assert.equal(r.skipped, 3);
  assert.equal(r.errors.length, 2);
  assert.equal(r.errors[0].row, 2);
  assert.match(r.errors[0].reason, /12\.3\.4/);
  assert.equal(r.errors[1].row, 5);
  assert.match(r.errors[1].reason, /31\/02\/2025/);
});

test("an unclosed quote is flagged instead of letting the import look complete", function(){
  var r = parseTrades('Trade Date,Symbol,Side,Quantity,Price,Brokerage\n' +
    '2025-03-04,XYZ.AX,BUY,12,10.25,3\n' +
    '"2025-03-05,XYZ.AX,BUY,8,11.00,3\n');
  assert.equal(r.trades.length, 1);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].row, 3);
  assert.match(r.errors[0].reason, /quoted cell/);
});

test("CommSec's Details column: buys, a sell, brokerage from the cash; non-trades skipped", function(){
  var r = parseTrades(COMMSEC);
  assert.equal(r.format, "CommSec");
  assert.equal(r.trades.length, 3);
  assert.equal(r.skipped, 1);
  assert.deepEqual(r.trades[0], { date: "2025-02-03", code: "ABC", side: "buy", units: 40, price: 25.5, brokerage: 19.95, reference: "C1001" });
  assert.equal(r.trades[2].side, "sell");
  assert.equal(r.trades[2].brokerage, 19.95);
});

test("named columns, a negative quantity for a sell", function(){
  var r = parseTrades(GENERIC);
  assert.equal(r.format, "columns");
  assert.equal(r.trades.length, 3);
  assert.equal(r.trades[2].side, "sell");
  assert.equal(r.trades[2].units, 5);
});

test("plan and apply: lots for buys, FIFO sales that leave the units held alone, and a re-read adds nothing", function(){
  var assets = [{ category: "Shares", what: "ABC (A)", symbol: "ABC", quantity: 35, price: 31 }, { category: "Shares", what: "ABC (B)", symbol: "ABC", quantity: 4 }];
  var trades = parseTrades(COMMSEC).trades;
  var plan = planTrades(assets, trades);
  assert.equal(plan[0].holdings.length, 2);
  assert.equal(plan[0].target, 0, "first holding by default");
  assert.equal(plan[0].lotsAfter, 35);
  assert.equal(plan[0].problem, "");
  var n = 0;
  var res = applyTrades(assets, plan, function(){ return "L" + (++n); });
  assert.deepEqual(res, { lots: 2, sales: 1, linked: 0 });
  var a = assets[0];
  assert.equal(a.quantity, 35, "units held untouched");
  assert.equal(a.lots[0].soldUnits, 15, "sold from the oldest lot");
  assert.equal(a.sales[0].parcels[0].acquired, "2025-02-03");
  assert.equal(a.sales[0].proceeds, 430.05);
  assert.equal(a.sales[0].costBase, Math.round((40 * 25.5 + 19.95) * 15 / 40 * 100) / 100);
  var again = planTrades(assets, trades);
  assert.equal(again[0].newBuys.length + again[0].newSales.length, 0);
  // Choosing the other holding, or leaving the code out.
  assert.equal(planTrades(assets, trades, { ABC: 1 })[0].target, 1);
  assert.equal(planTrades(assets, trades, { ABC: "skip" })[0].target, null);
  assert.match(planTrades([], trades)[0].problem, /No holding/);
  assert.match(tradesPreviewHtml(plan, assets), /ABC/);
});

// ---------------- v3.96.0: Excel reports, a GST column, sales already recorded ----------------
import { parseTradeSheets } from "../src/calc/brokertrades.js";
import { readXlsx, sheetGrid } from "../src/lib/xlsx.js";
import zlib from "node:zlib";

// A tiny .xlsx built by hand: a zip holding the parts the reader needs, deflated like Excel's.
function zip(files){
  var locals = [], central = [], off = 0;
  Object.keys(files).forEach(function(name){
    var raw = Buffer.from(files[name]), data = zlib.deflateRawSync(raw), nm = Buffer.from(name);
    var lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26);
    locals.push(lh, nm, data);
    var ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    central.push(ch, nm);
    off += 30 + nm.length + data.length;
  });
  var cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return new Uint8Array(Buffer.concat(locals.concat([cd, end])));
}
function sheetXml(rows){
  return '<worksheet><sheetData>' + rows.map(function(r, i){
    return '<row r="' + (i + 1) + '">' + r.map(function(v, j){ var ref = String.fromCharCode(65 + j) + (i + 1);
      return typeof v === "number" ? '<c r="' + ref + '"><v>' + v + '</v></c>' : '<c r="' + ref + '" t="inlineStr"><is><t>' + v + '</t></is></c>'; }).join("") + '</row>';
  }).join("") + '</sheetData></worksheet>';
}

test("a broker's Excel report: every sheet read, GST added to the brokerage", async function(){
  var head = ["Trade Date", "Settlement Date", "Symbol", "Name", "Side", "Trade Identifier", "Units", "Avg. Price", "Value", "Fees", "GST", "Total Value"];
  var bytes = zip({
    "xl/workbook.xml": '<workbook><sheets><sheet name="Notes" sheetId="1" r:id="rId1"/><sheet name="Aus" sheetId="2" r:id="rId2"/><sheet name="US" sheetId="3" r:id="rId3"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Target="worksheets/sheet3.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml": sheetXml([["This report is a summary"]]),
    "xl/worksheets/sheet2.xml": sheetXml([head, ["2025-03-04", "2025-03-06", "ABC ", " Fund A", "Buy", "T1", 30, 12.5, 375, 2.73, 0.27, 378], ["2026-02-02", "2026-02-04", "ABC ", " Fund A", "Sell", "T2", -10, 15, -150, 2.73, 0.27, -147]]),
    "xl/worksheets/sheet3.xml": sheetXml([head, ["2025-05-01", "2025-05-05", "XYZ ", " Corp", "Buy", "T3", 4, 9.5, 38, 0, 0, 38]])
  });
  var sheets = await readXlsx(bytes);
  assert.deepEqual(sheets.map(function(s){ return s.name; }), ["Notes", "Aus", "US"]);
  var r = parseTradeSheets(sheets.map(function(s){ return s.grid; }));
  assert.equal(r.trades.length, 3);
  assert.deepEqual(r.trades[0], { date: "2025-03-04", code: "ABC", side: "buy", units: 30, price: 12.5, brokerage: 3, reference: "T1" });
  assert.equal(r.trades[2].side, "sell");
  assert.equal(r.trades[2].units, 10);
  assert.equal(sheetGrid('<row><c r="B1" t="inlineStr"><is><t>x &amp; y</t></is></c></row>', [])[0][1], "x & y", "a cell's place comes from its reference; entities decoded");
});

test("a sale already recorded uses up the lots the file brings, instead of being counted twice", function(){
  var assets = [{ category: "Shares", what: "ABC", symbol: "ABC", quantity: 0,
    sales: [{ date: "2026-02-02", units: 30, proceeds: 420, costBase: 378, parcels: [{ acquired: "2025-03-04", units: 30, costBase: 378 }] }] }];
  var trades = [{ date: "2025-03-04", code: "ABC", side: "buy", units: 30, price: 12.5, brokerage: 3 }, { date: "2026-02-02", code: "ABC", side: "sell", units: 30, price: 14.1, brokerage: 3 }];
  var plan = planTrades(assets, trades);
  assert.equal(plan[0].newSales.length, 0);
  assert.equal(plan[0].lotsAfter, 0);
  assert.equal(plan[0].problem, "");
  var res = applyTrades(assets, plan, function(){ return "L1"; });
  assert.deepEqual(res, { lots: 1, sales: 0, linked: 1 });
  assert.equal(assets[0].lots[0].soldUnits, 30);
  assert.equal(assets[0].sales[0].parcels[0].lotId, "L1");
  assert.equal(assets[0].sales[0].costBase, 378, "the recorded cost base stands");
  assert.equal(planTrades(assets, trades)[0].newBuys.length, 0, "reading it again adds nothing");
});

test("a holding typed to four decimals agrees with lots kept to eight", function(){
  var assets = [{ category: "Shares", what: "XYZ", symbol: "XYZ", quantity: 4.3125 }];
  var trades = [{ date: "2025-05-01", code: "XYZ", side: "buy", units: 4, price: 9.5, brokerage: 0 }, { date: "2025-05-01", code: "XYZ", side: "buy", units: 0.31248, price: 9.5, brokerage: 3 }];
  var plan = planTrades(assets, trades);
  assert.equal(plan[0].problem, "");
  applyTrades(assets, plan, function(){ return "L" + Math.random(); });
  assert.ok(assets[0].avgCost > 9.5, "avg cost follows the lots");
});

test("a crypto exchange's order history: coins, the rate before the fee, the fee in dollars", function(){
  var csv = '"Transaction Date","Type","Market","Amount","Rate inc. fee","Rate ex. fee","Fee","Fee AUD (inc GST)","GST AUD","Total AUD","Total (inc GST)"\n' +
    '14/02/2026 09:10 AM,Buy,XYZ/AUD,0.01,50500,50000,5 AUD,5.00,0.45,505.00,505.00 AUD\n' +
    '20/06/2025 03:00 PM,Sell,ABC/AUD,2.5,9.9,10,0.25 AUD,0.25,0.02,24.75,24.75 AUD\n';
  var r = parseTrades(csv);
  assert.equal(r.format, "crypto exchange");
  assert.deepEqual(r.trades.map(function(t){ return [t.date, t.code, t.side, t.units, t.price, t.brokerage]; }),
    [["2025-06-20", "ABC", "sell", 2.5, 10, 0.25], ["2026-02-14", "XYZ", "buy", 0.01, 50000, 5]]);
});

test("a sale can only use what was bought before it; any shortfall is said out loud", function(){
  var assets = [{ category: "Shares", what: "XYZ", symbol: "XYZ", quantity: 0.5 }];
  var trades = [
    { date: "2024-04-01", code: "XYZ", side: "buy", units: 0.3, price: 100, brokerage: 1 },
    { date: "2024-09-30", code: "XYZ", side: "sell", units: 0.31, price: 120, brokerage: 1 },
    { date: "2026-02-01", code: "XYZ", side: "buy", units: 0.5, price: 150, brokerage: 2 }
  ];
  var plan = planTrades(assets, trades);
  assert.equal(plan[0].lotsAfter, 0.5, "the later buy is untouched by the earlier sale");
  assert.equal(plan[0].short, 0.01);
  assert.match(plan[0].problem, /0\.01 more units than had been bought before it/);
  applyTrades(assets, plan, function(){ return "L" + Math.random(); });
  assert.equal(assets[0].sales[0].parcels.length, 1);
  assert.equal(assets[0].lots[1].soldUnits, 0);
  assert.ok(Math.abs(assets[0].avgCost - (0.5 * 150 + 2) / 0.5) < 0.001);
});


test("broker reads keep source currencies and report partial/duplicate rows", () => {
  const csv='Date,Code,Side,Quantity,Price,Brokerage,Currency\n2026-10-01,EXA,Buy,100,20,0,AUD\n2026-10-01,EXA,Buy,100,20,0,AUD\n2026-02-31,EXA,Buy,100,20,0,AUD\n2026-10-02,EXB,Buy,100,30,0,USD';
  const parsed=parseTrades(csv);
  assert.equal(parsed.trades.length,2); assert.equal(parsed.duplicates,1); assert.equal(parsed.skipped,1);
  assert.equal(parsed.trades[0].currency,'AUD'); assert.equal(parsed.trades[1].currency,'USD');
  const grids=[csv.split('\n').map(l=>l.split(',')),[['Unsupported','Columns'],['Example','row']]];
  const batch=parseTradeSheets(grids);
  assert.equal(batch.unrecognised,1); assert.equal(batch.skipped,3);
  assert.equal(parseTradeSheets([grids[0],grids[0]]).trades.length,2);
});


test("different source references preserve separate same-day trades", () => {
  const parsed=parseTrades('Date,Code,Side,Quantity,Price,Reference\n2026-10-01,EXA,Buy,100,20,Example order A\n2026-10-01,EXA,Buy,100,20,Example order B');
  assert.equal(parsed.trades.length,2); assert.equal(parsed.duplicates,undefined);
});


test("an unsupported explicit transaction type is not guessed to be a buy", () => {
  const parsed=parseTrades('Date,Code,Side,Quantity,Price\n2026-10-01,EXA,Dividend,100,20');
  assert.equal(parsed.trades.length,0); assert.equal(parsed.skipped,1);
});


test("overflowing trade consideration is skipped before review", () => {
  const n='9'.repeat(200);
  const parsed=parseTrades('Date,Code,Side,Quantity,Price\n2026-10-01,EXA,Buy,'+n+','+n);
  assert.equal(parsed.trades.length,0); assert.equal(parsed.skipped,1);
});

// ---------------- Semicolon CSVs and near-duplicate lots (roadmap item 269) ----------------

test("a semicolon-separated broker file reads with its own delimiter", function(){
  var r = parseTrades("Trade Date;Symbol;Side;Quantity;Price\n03/02/2026;ABC;Buy;10;12,50\n");
  assert.equal(r.delimiter, ";");
  assert.equal(r.trades.length, 1);
  assert.equal(r.trades[0].date, "2026-02-03");
  assert.equal(r.trades[0].price, 12.5);
});

test("a lot typed to four decimals agrees with the broker's eight — but a different quantity is still new", function(){
  var assets = [{ category: "Shares", what: "XYZ", symbol: "XYZ", quantity: 10.1234,
    lots: [{ id: "L1", date: "2025-05-01", units: 10.1234, price: 9.5, brokerage: 0, soldUnits: 0 }] }];
  var same = planTrades(assets, [{ date: "2025-05-01", code: "XYZ", side: "buy", units: 10.12344, price: 9.5, brokerage: 0 }]);
  assert.equal(same[0].newBuys.length, 0);
  var different = planTrades(assets, [{ date: "2025-05-01", code: "XYZ", side: "buy", units: 10.1235, price: 9.5, brokerage: 0 }]);
  assert.equal(different[0].newBuys.length, 1);
});
