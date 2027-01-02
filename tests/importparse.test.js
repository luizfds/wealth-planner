import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { parseAmount, parseImportDate, detectDateOrder, dateOrderAmbiguous, looksLikeDate, csvUnclosedQuote, detectCsvDelimiter, decodeImportBytes, nearDuplicateName } from "../src/calc/importparse.js";
import { csvCell, buildCsv, parseCsv } from "../src/lib/backup.js";
import { parseExpensesImportCsv } from "../src/components/expenses-lines.js";

// One shared number/date parser for every import (roadmap item 268). The cases that
// used to read wrong, silently, in one import or another.

// ---------------- Amounts ----------------

test("a decimal comma is a decimal point, not a thousands separator", function(){
  assert.equal(parseAmount("12,50").value, 12.5);
  assert.equal(parseAmount("12,5").value, 12.5);
  assert.equal(parseAmount("1,23").value, 1.23);
  assert.equal(parseAmount("0,99").value, 0.99);
});

test("a comma followed by exactly three digits is a thousands separator", function(){
  assert.equal(parseAmount("1,234").value, 1234);
  assert.equal(parseAmount("12,345").value, 12345);
  assert.equal(parseAmount("1,234,567").value, 1234567);
  assert.equal(parseAmount("1,234.56").value, 1234.56);
  assert.equal(parseAmount("1.234,56").value, 1234.56);
  assert.equal(parseAmount("1,234.567").value, 1234.567);
  assert.equal(parseAmount("1.234,567").value, 1234.567);
  assert.ok(parseAmount("1,234.567.890").error);
});

// Item 290: "0,123" is ambiguous — 0.123 as a decimal comma, 123 as a thousands
// group — so it is flagged, never guessed. The thousands reading still holds
// wherever the first group cannot be a leading zero.
test("a three-decimal comma amount with a leading zero is flagged, not read 1000x wrong", function(){
  assert.equal(parseAmount("0,123").error, "\"0,123\" could be 0.123 or 123 — check the amount");
  assert.equal(parseAmount("01,234").error, "\"01,234\" could be 01.234 or 1234 — check the amount");
  assert.equal(parseAmount("(0,123)").error, "\"(0,123)\" could be 0.123 or 123 — check the amount");
  assert.equal(parseAmount("0,123 AUD").error, "\"0,123 AUD\" could be 0.123 or 123 — check the amount");
  assert.equal(parseAmount("1,234").value, 1234);
  assert.equal(parseAmount("0,99").value, 0.99);
});

test("an accounting negative in parentheses is negative, and so is a minus anywhere it belongs", function(){
  assert.equal(parseAmount("(45.20)").value, -45.2);
  assert.equal(parseAmount("(1,234.50)").value, -1234.5);
  assert.equal(parseAmount("-45.20").value, -45.2);
  assert.equal(parseAmount("45.20-").value, -45.2);
  assert.equal(parseAmount("$-2.00").value, -2);
  assert.equal(parseAmount("-$2.00").value, -2);
});

test("currency symbols, spaces and a three-letter code are stripped, not read as digits", function(){
  assert.equal(parseAmount("$1,234.56").value, 1234.56);
  assert.equal(parseAmount("45.20 AUD").value, 45.2);
  assert.equal(parseAmount("USD 45.20").value, 45.2);
  assert.equal(parseAmount("1 234,50").value, 1234.5);
  assert.equal(parseAmount("45").value, 45);
  assert.equal(parseAmount("$45").value, 45);
});

test("a number the parser cannot read cleanly is an error, never a silent truncation", function(){
  assert.equal(parseAmount("12.3.4").error, "\"12.3.4\" is not a readable amount");
  assert.equal(parseAmount("12.5a").error, "\"12.5a\" is not a readable amount");
  assert.equal(parseAmount("abc").error, "\"abc\" is not a readable amount");
  assert.equal(parseAmount("1,23,456").error, "\"1,23,456\" is not a readable amount");
  assert.equal(parseAmount("12-34").error, "\"12-34\" is not a readable amount");
});

test("a blank, or a cell with no digits at all, is no amount — not an error", function(){
  assert.equal(parseAmount(""), null);
  assert.equal(parseAmount("   "), null);
  assert.equal(parseAmount(null), null);
  assert.equal(parseAmount("-"), null);
  assert.equal(parseAmount("$"), null);
});

// ---------------- Dates ----------------

test("a numeric date reads in the order given", function(){
  assert.equal(parseImportDate("03/02/2025", "DMY"), "2025-02-03");
  assert.equal(parseImportDate("03/02/2025", "MDY"), "2025-03-02");
  assert.equal(parseImportDate("03-02-25", "DMY"), "2025-02-03");
  assert.equal(parseImportDate("2025-03-04T10:01:00Z"), "2025-03-04");
  assert.equal(parseImportDate("4 Mar 2025"), "2025-03-04");
  assert.equal(parseImportDate("15-Mar-26"), "2026-03-15");
  assert.equal(parseImportDate("Mar 15 2026"), "2026-03-15");
});

test("a date that cannot exist is not a date in either order", function(){
  assert.equal(parseImportDate("31/02/2025", "DMY"), null);
  assert.equal(parseImportDate("31/02/2025", "MDY"), null);
  assert.equal(parseImportDate("13/13/2025", "DMY"), null);
  assert.equal(parseImportDate("not a date", "DMY"), null);
});

test("the file's format is detected from a day value over 12, and ambiguity is reported", function(){
  assert.equal(detectDateOrder(["03/02/2025", "13/02/2025"]), "DMY");
  assert.equal(detectDateOrder(["02/13/2025"]), "MDY");
  assert.equal(detectDateOrder(["03/02/2025"]), "DMY");
  assert.equal(detectDateOrder(["03/02/2025", "13/02/2025", "02/13/2025"]), "DMY");
  assert.equal(dateOrderAmbiguous(["03/02/2025"]), true);
  assert.equal(dateOrderAmbiguous(["03/02/2025", "13/02/2025"]), false);
  assert.equal(dateOrderAmbiguous(["2025-02-03"]), false);
});

test("looksLikeDate tells a malformed date from a row that is simply not a date", function(){
  assert.equal(looksLikeDate("31/02/2025"), true);
  assert.equal(looksLikeDate("03/02/2025"), true);
  assert.equal(looksLikeDate("Total"), false);
  assert.equal(looksLikeDate("2026"), false);
  assert.equal(looksLikeDate(""), false);
});

test("an unclosed quote at the end of the file is detected", function(){
  assert.equal(csvUnclosedQuote("a,b\n\"x,y\nz"), true);
  assert.equal(csvUnclosedQuote("a,\"b\"\"c\",d\n"), false);
  assert.equal(csvUnclosedQuote("a,b\nc,d\n"), false);
});

// ---------------- CSV round-trip ----------------

test("a formula-like description opens as text, and a round-tripped export reads back identically", function(){
  assert.equal(csvCell("=SUM(A1:A2)"), "\"\t=SUM(A1:A2)\"");
  assert.equal(csvCell("+61 400 000 000"), "\"\t+61 400 000 000\"");
  assert.equal(csvCell("@SUM(A1)"), "\"\t@SUM(A1)\"");
  assert.equal(csvCell("-45.20"), "-45.20");
  assert.equal(csvCell("45.20"), "45.20");
  assert.equal(csvCell("Fern Grocer"), "Fern Grocer");
  // A negative number stays a number in a spreadsheet; a "-" that is not a number does not.
  assert.equal(csvCell("-2+3"), "\"\t-2+3\"");
  // The round-trip: an export built by buildCsv reads back through the row import with
  // the same amounts and the same descriptions — including a formula-like one.
  var csv = buildCsv(["What", "Classification", "Category", "Amount", "Frequency", "Account", "Source"], [
    ["Example gym", "Wants", "", "12,50", "Monthly", "", ""],
    ["=SUM(A1:A2)", "Wants", "", "45.20", "Monthly", "", ""],
    ["Fern Grocer", "Wants", "Groceries", "1,234.56", "Monthly", "", ""]
  ]);
  var back = parseExpensesImportCsv(csv);
  assert.equal(back.errors.length, 0);
  assert.equal(back.valid.length, 3);
  assert.equal(back.valid[0].amount, 12.5);
  assert.equal(back.valid[1].what, "=SUM(A1:A2)");
  assert.equal(back.valid[1].amount, 45.2);
  assert.equal(back.valid[2].amount, 1234.56);
  // And the plain CSV parser reads the escaped cell back as the same text.
  assert.deepEqual(parseCsv(csvCell("=SUM(A1:A2)")), [["\t=SUM(A1:A2)"]]);
});

// ---------------- Delimiter, encoding, near names (roadmap item 269) ----------------

test("a semicolon-separated file is detected by its delimiter, not read as one column", function(){
  assert.equal(detectCsvDelimiter("Date;Description;Amount\n10/11/2026;FERN GROCER;12,50\n"), ";");
  assert.equal(detectCsvDelimiter("Date,Description,Amount\n10/11/2026,FERN GROCER,12.50\n"), ",");
  assert.equal(detectCsvDelimiter("Date\tDescription\tAmount\n10/11/2026\tFERN GROCER\t12.50\n"), "\t");
  // A footer line of a different width must not veto the delimiter the data rows use.
  assert.equal(detectCsvDelimiter("Date;Description;Amount\n10/11/2026;FERN GROCER;12,50\nBalance: 123.45\n"), ";");
  // A semicolon inside a quoted comma-file cell is not a delimiter.
  assert.equal(detectCsvDelimiter("Date,Description,Amount\n10/11/2026,\"FERN; GROCER\",12.50\n"), ",");
  // One column, or nothing at all, stays a comma file — the old behaviour.
  assert.equal(detectCsvDelimiter("Just some words\n"), ",");
  assert.equal(detectCsvDelimiter(""), ",");
});

test("a file's bytes are decoded by BOM first, then strict UTF-8, then Windows-1252", function(){
  var utf8 = decodeImportBytes(new Uint8Array([0x43, 0x61, 0x66, 0xC3, 0xA9]));
  assert.equal(utf8.text, "Café");
  assert.equal(utf8.encoding, "UTF-8");
  assert.equal(utf8.guessed, false);
  var bom = decodeImportBytes(new Uint8Array([0xEF, 0xBB, 0xBF, 0x44, 0x61, 0x74, 0x65]));
  assert.equal(bom.text, "Date");
  assert.equal(bom.encoding, "UTF-8");
  var latin1 = decodeImportBytes(new Uint8Array([0x43, 0x61, 0x66, 0xE9]));
  assert.equal(latin1.text, "Café");
  assert.equal(latin1.encoding, "Windows-1252");
  assert.equal(latin1.guessed, true);
  var smartQuote = decodeImportBytes(new Uint8Array([0x93, 0x48, 0x69, 0x94]));
  assert.equal(smartQuote.text, "“Hi”");
  var utf16 = decodeImportBytes(new Uint8Array([0xFF, 0xFE, 0x44, 0x00, 0x61, 0x00, 0x74, 0x00, 0x65, 0x00]));
  assert.equal(utf16.text, "Date");
  assert.equal(utf16.encoding, "UTF-16");
});

// Item 292: a BOM-less UTF-16 file — null bytes on one parity — is sniffed as
// UTF-16 instead of falling back to Windows-1252 and garbling every description.
// The fixtures are real UTF-16 bytes, built a code unit at a time.
test("a BOM-less UTF-16 file is sniffed from its null bytes, not read as Windows-1252", function(){
  function utf16le(s){ var out = []; for(var i = 0; i < s.length; i++){ var c = s.charCodeAt(i); out.push(c & 0xFF, c >> 8); } return new Uint8Array(out); }
  function utf16be(s){ var out = []; for(var i = 0; i < s.length; i++){ var c = s.charCodeAt(i); out.push(c >> 8, c & 0xFF); } return new Uint8Array(out); }
  var csv = "Date,Description,Amount\n10/11/2026,Fern Grocer Café,12.50\n";
  var le = decodeImportBytes(utf16le(csv));
  assert.equal(le.text, csv);
  assert.equal(le.encoding, "UTF-16");
  assert.equal(le.guessed, true);
  var be = decodeImportBytes(utf16be(csv));
  assert.equal(be.text, csv);
  assert.equal(be.encoding, "UTF-16");
  assert.equal(be.guessed, true);
  // A UTF-8 file with a stray null in it is still UTF-8 — one null is not a pattern.
  var stray = decodeImportBytes(new TextEncoder().encode("Date,Description\n10/11/2026,Fern\u0000Grocer\n"));
  assert.equal(stray.encoding, "UTF-8");
  assert.equal(stray.guessed, false);
});

test("a near-duplicate name drops only trivial differences", function(){
  assert.equal(nearDuplicateName("Fern Grocer 1234"), "fern grocer");
  assert.equal(nearDuplicateName("FERN CAFÉ"), "fern cafe");
  assert.equal(nearDuplicateName("Fern-Grocer"), "fern grocer");
  // Words are never dropped: the bracketed word may be the whole distinction.
  assert.equal(nearDuplicateName("Fern Grocer (weekly)"), "fern grocer weekly");
  assert.notEqual(nearDuplicateName("Fern Grocer (weekly)"), nearDuplicateName("Fern Grocer"));
  assert.equal(nearDuplicateName(""), "");
});

import { notificationDrafts } from "../src/calc/importparse.js";
test("payment messages stay drafts, skip balance and failed payments and require uncertain fields",()=>{
  assert.deepEqual(notificationDrafts("28 Dec 2026\nYou spent $42.50 at Fern Grocer\nAvailable balance $800.00\nDeclined $140.00\nPaid $1,230.00 to Home Store"),[
    {date:"2026-12-28",description:"Fern Grocer",amount:42.5,direction:"debit"},
    {date:"2026-12-28",description:"Home Store",amount:1230,direction:"debit"}]);
  assert.equal(notificationDrafts("Yesterday\nCafe $12.00")[0].date,"");
  assert.equal(notificationDrafts("Cafe $12.00")[0].direction,"");
  assert.deepEqual(notificationDrafts("Spent US$20.00 at Cafe\nReceived $12 USD\nCafe $10.123\nCafe $1,20"),[]);
  assert.equal(notificationDrafts("Shop $12.50.")[0].amount,12.5);
  assert.equal(notificationDrafts("123456\n$9.00")[0].description,"");
  assert.equal(notificationDrafts("Received $50 from Sam")[0].direction,"credit");
  assert.deepEqual(notificationDrafts("OTP $35.00\n$50.00 total $23.50"),[]);
});

test("notification merchants exclude card identifiers even across sparse OCR lines",()=>{
  const shop=text=>notificationDrafts(text)[0].description;
  assert.equal(shop("Mastercard ending...1234 $42.50"),"");
  assert.equal(shop("You spent $42.50 on your Mastercard ending in 1234"),"");
  assert.equal(shop("Fern Grocer\n\nMastercard ending…1234 $42.50"),"Fern Grocer");
  assert.equal(shop("Fern Grocer\nMastercard ending in 1234\n\n$42.50"),"Fern Grocer");
  assert.equal(shop("$42.50 Mastercard ending...1234\n\nat Fern Grocer"),"Fern Grocer");
  assert.equal(shop("Mastercard ending ••1234 used at Fern Grocer $42.50"),"Fern Grocer");
  assert.equal(shop("You spent $42.50 at Fern Grocer with your Visa •••• 1234"),"Fern Grocer");
  assert.equal(shop("Farmers of Australia $42.50"),"Farmers of Australia");
  assert.deepEqual(notificationDrafts("Mastercard ending...1234 $8.50\nFern Grocer $42.50").map(d=>d.description),["","Fern Grocer"]);
});

test("stacked card payments use the merchant below each amount, preserving repeats and dates",()=>{
  const charge="$12.00 paid from Mastercard ending...1234.";
  const rows=notificationDrafts([
    "Westpa","Payment 8:06 pm",charge,"WWW.EXAMPLE.COM.AU    SYDNEY",
    "Payment 8:05 pm",charge,"WWW.EXAMPLE.COM.AU    SYDNEY",
    "Payment 1/1/27",charge,"PAYPAL *SHOP    MELBOURNE",
    "Payment 31/12/26","$1000.00 paid from Mastercard","ending...1234. Example Living    MAR...",
    "Payment 31/12/26",charge,"SYDNEY",
    "Payment 31/12/26",charge,
    "Payment 9:10 pm",charge,"Local    Sydney    AU",
    "Payment declined",charge,"Ignored"
  ].join("\n\n"));
  assert.deepEqual(rows.map(r=>[r.description,r.date,r.time]),[
    ["WWW.EXAMPLE.COM.AU","","8:06 pm"],["WWW.EXAMPLE.COM.AU","","8:05 pm"],
    ["PAYPAL *SHOP","2027-01-01",undefined],["Example Living","2026-12-31",undefined],
    ["","2026-12-31",undefined],["","2026-12-31",undefined],["Local","","9:10 pm"]
  ]);
  assert.ok(rows.every(r=>r.direction==="debit"));
});
