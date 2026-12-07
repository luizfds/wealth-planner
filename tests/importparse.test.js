import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { parseAmount, parseImportDate, detectDateOrder, dateOrderAmbiguous, looksLikeDate, csvUnclosedQuote } from "../src/calc/importparse.js";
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
