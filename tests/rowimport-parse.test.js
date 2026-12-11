import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { parseExpensesImportCsv } from "../src/components/expenses-lines.js";
import { parseIncomeImportCsv } from "../src/components/income.js";
import { parseAssetsImportCsv } from "../src/components/assets.js";

// The spreadsheet row imports read by the shared number parser (roadmap item 268).
// Invented rows, no household involved.

var BUDGET_HEADER = "What,Classification,Category,Amount,Frequency,Account,Source\n";
var INCOME_HEADER = "What,Type,Amount,Frequency,Person,Account,Super,Sacrifice mode,Sacrifice value\n";
var ASSETS_HEADER = "What,Category,Amount\n";

test("a decimal comma is a decimal point in a budget import, not 100x the amount", function(){
  var r = parseExpensesImportCsv(BUDGET_HEADER + "Example gym,Wants,,\"12,50\",Monthly,,\n");
  assert.equal(r.errors.length, 0);
  assert.equal(r.valid.length, 1);
  assert.equal(r.valid[0].amount, 12.5);
});

test("an accounting negative stays negative in an income import", function(){
  var r = parseIncomeImportCsv(INCOME_HEADER + "Pay,Net,\"(45.20)\",Monthly,Alex,,\n");
  assert.equal(r.errors.length, 0);
  assert.equal(r.valid.length, 1);
  assert.equal(r.valid[0].amount, -45.2);
});

test("MO-1: a Gross income row with no person is rejected — pay belongs to a person", function(){
  var r = parseIncomeImportCsv(INCOME_HEADER + "Pay,Gross,1000,Monthly,,,\n");
  assert.equal(r.valid.length, 0);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].reason, /needs a person/);
  var ok = parseIncomeImportCsv(INCOME_HEADER + "Pay,Gross,1000,Monthly,Alex,,\n" + "Other,Net,500,Monthly,,,\n");
  assert.equal(ok.errors.length, 0);
  assert.equal(ok.valid.length, 2, "Gross with a person, and Net with no person, both import");
});

test("a malformed amount is flagged and the row is left out, with the reason", function(){
  var r = parseExpensesImportCsv(BUDGET_HEADER + "Example gym,Wants,,12.3.4,Monthly,,\n" + "Example water,Needs,,90,Quarterly,,\n");
  assert.equal(r.valid.length, 1);
  assert.equal(r.valid[0].what, "Example water");
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].row, 2);
  assert.match(r.errors[0].reason, /12\.3\.4/);
  var a = parseAssetsImportCsv(ASSETS_HEADER + "Savings,Other,12.3.4\n");
  assert.equal(a.valid.length, 0);
  assert.equal(a.errors.length, 1);
  assert.match(a.errors[0].reason, /12\.3\.4/);
});

test("a decimal comma reads in a shares quantity and an asset amount", function(){
  var a = parseAssetsImportCsv("What,Category,Symbol,Quantity,Price\nExample shares,Shares,XYZ,\"12,50\",10\n");
  assert.equal(a.errors.length, 0);
  assert.equal(a.valid.length, 1);
  assert.equal(a.valid[0].quantity, 12.5);
  var b = parseAssetsImportCsv(ASSETS_HEADER + "Savings,Other,\"1,234\"\n");
  assert.equal(b.errors.length, 0);
  assert.equal(b.valid[0].amount, 1234);
});

test("an unclosed quote is flagged instead of letting the import look complete", function(){
  var r = parseExpensesImportCsv(BUDGET_HEADER + "Example gym,Wants,,40,Monthly,,\n\"Example water,Needs,,90,Quarterly,,\n");
  assert.equal(r.valid.length, 1);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].reason, /quoted cell/);
});

test("a semicolon-separated row import reads with its own delimiter", function(){
  var r = parseExpensesImportCsv("What;Classification;Category;Amount;Frequency;Account;Source\nExample gym;Wants;;12,50;Monthly;;\n");
  assert.equal(r.delimiter, ";");
  assert.equal(r.errors.length, 0);
  assert.equal(r.valid.length, 1);
  assert.equal(r.valid[0].amount, 12.5);
  var a = parseAssetsImportCsv("What;Category;Amount\nSavings;Other;1,234\n");
  assert.equal(a.delimiter, ";");
  assert.equal(a.valid[0].amount, 1234);
});
