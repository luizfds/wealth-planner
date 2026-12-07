import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { readXlsx, parseStyles, excelSerialToIso } from "../src/lib/xlsx.js";
import { parseTradeSheets } from "../src/calc/brokertrades.js";

// Excel serial dates (roadmap item 269): a date stored as a serial number used to read
// as the raw number. Real .xlsx bytes, built by hand — a zip holding the parts the
// reader needs, deflated like Excel's — not a mock of the reader itself.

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
function cell(ref, v, style){
  var s = style != null ? ' s="' + style + '"' : "";
  return typeof v === "number" ? '<c r="' + ref + '"' + s + '><v>' + v + '</v></c>' : '<c r="' + ref + '"' + s + ' t="inlineStr"><is><t>' + v + '</t></is></c>';
}
function sheetXml(rows){
  return '<worksheet><sheetData>' + rows.map(function(r, i){
    return '<row r="' + (i + 1) + '">' + r.map(function(c, j){ return cell(String.fromCharCode(65 + j) + (i + 1), c.v, c.s); }).join("") + '</row>';
  }).join("") + '</sheetData></worksheet>';
}
var STYLES = '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="h:mm"/></numFmts>' +
  '<cellXfs>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>' +
  '<xf numFmtId="14" fontId="0" fillId="0" borderId="0"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0"/>' +
  '<xf numFmtId="9" fontId="0" fillId="0" borderId="0"/>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0"/>' +
  '</cellXfs></styleSheet>';
function workbookXml(){
  return '<workbook><sheets><sheet name="Trades" sheetId="1" r:id="rId1"/></sheets></workbook>';
}
function relsXml(){
  return '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>';
}

test("an Excel serial is a date, with the 1900 leap-year bug accounted for", function(){
  assert.equal(excelSerialToIso(1), "1900-01-01");
  assert.equal(excelSerialToIso(59), "1900-02-28");
  assert.equal(excelSerialToIso(61), "1900-03-01");
  assert.equal(excelSerialToIso(44927), "2023-01-01");
  assert.equal(excelSerialToIso(45658), "2025-01-01");
  // A fractional part is a time of day; only the date is read.
  assert.equal(excelSerialToIso(45658.75), "2025-01-01");
  assert.equal(excelSerialToIso(0), null);
  assert.equal(excelSerialToIso(-5), null);
  assert.equal(excelSerialToIso("abc"), null);
});

test("the style table says which formats are dates — built-in, custom, and time-only", function(){
  assert.deepEqual(parseStyles(STYLES), [false, true, true, false, false]);
  assert.equal(parseStyles(""), null);
  assert.equal(parseStyles("<styleSheet></styleSheet>"), null);
});

test("a date-formatted serial reads as a date; a plain number and a time stay as they are", async function(){
  var bytes = zip({
    "xl/workbook.xml": workbookXml(),
    "xl/_rels/workbook.xml.rels": relsXml(),
    "xl/styles.xml": STYLES,
    "xl/worksheets/sheet1.xml": sheetXml([
      [{ v: "Trade Date" }, { v: "Code" }, { v: "Units" }],
      [{ v: 45658, s: 1 }, { v: "ABC" }, { v: 10 }],
      [{ v: 44927, s: 2 }, { v: "XYZ" }, { v: 4 }],
      [{ v: 45658 }, { v: "DEF" }, { v: 2 }],
      [{ v: "not a date", s: 1 }, { v: "GHI" }, { v: 1 }],
      [{ v: 0.5, s: 4 }, { v: "JKL" }, { v: 1 }]
    ])
  });
  var sheets = await readXlsx(bytes);
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].name, "Trades");
  assert.deepEqual(sheets[0].grid[1], ["2025-01-01", "ABC", "10"]);
  assert.deepEqual(sheets[0].grid[2], ["2023-01-01", "XYZ", "4"]);
  assert.deepEqual(sheets[0].grid[3], ["45658", "DEF", "2"]);
  assert.deepEqual(sheets[0].grid[4], ["not a date", "GHI", "1"]);
  assert.deepEqual(sheets[0].grid[5], ["0.5", "JKL", "1"]);
});

test("without a style table nothing is converted", async function(){
  var bytes = zip({
    "xl/workbook.xml": workbookXml(),
    "xl/_rels/workbook.xml.rels": relsXml(),
    "xl/worksheets/sheet1.xml": sheetXml([[{ v: "Trade Date" }], [{ v: 45658, s: 1 }]])
  });
  var sheets = await readXlsx(bytes);
  assert.deepEqual(sheets[0].grid[1], ["45658"]);
});

test("a broker's Excel report with serial dates reads as trades, not raw numbers", async function(){
  var bytes = zip({
    "xl/workbook.xml": workbookXml(),
    "xl/_rels/workbook.xml.rels": relsXml(),
    "xl/styles.xml": STYLES,
    "xl/worksheets/sheet1.xml": sheetXml([
      [{ v: "Trade Date" }, { v: "Symbol" }, { v: "Side" }, { v: "Units" }, { v: "Price" }],
      [{ v: 45658, s: 1 }, { v: "ABC" }, { v: "Buy" }, { v: 10 }, { v: 12.5 }]
    ])
  });
  var sheets = await readXlsx(bytes);
  var r = parseTradeSheets(sheets.map(function(s){ return s.grid; }));
  assert.equal(r.trades.length, 1);
  assert.deepEqual(r.trades[0], { date: "2025-01-01", code: "ABC", side: "buy", units: 10, price: 12.5, brokerage: 0 });
});

test("Excel bytes resolve shared strings and the right worksheet in workbook order", async () => {
  const bytes = zip({
    "xl/workbook.xml": '<workbook><sheets><sheet name="Cash &amp; fees" sheetId="8" r:id="rId9"/>' +
      '<sheet name="Trades" sheetId="2" r:id="rId2"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId2" Target="worksheets/trades.xml"/>' +
      '<Relationship Id="rId9" Target="/xl/worksheets/cash.xml"/></Relationships>',
    "xl/sharedStrings.xml": '<sst><si><t>Transfer</t></si><si><r><t>Broker &amp; </t></r><r><t>fees</t></r></si></sst>',
    "xl/worksheets/cash.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c>' +
      '<c r="C1" t="s"><v>1</v></c></row></sheetData></worksheet>',
    "xl/worksheets/trades.xml": sheetXml([[{ v: "Trade Date" }, { v: "Symbol" }]])
  });
  assert.deepEqual(await readXlsx(bytes), [
    { name: "Cash & fees", grid: [["Transfer", "", "Broker & fees"]] },
    { name: "Trades", grid: [["Trade Date", "Symbol"]] }
  ]);
});
