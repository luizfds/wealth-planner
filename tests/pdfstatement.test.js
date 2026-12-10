import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { statementFromLines, statementCsv, leadingDate, moneyOf, agentStatementFromLines, isAgentStatement, propertyNamedIn } from "../src/calc/pdfstatement.js";
import { linesOf, pdfLines } from "../src/lib/pdftext.js";
import { parseCsvGrid as parseCsv } from "../src/calc/pricesheet.js";
import { statementPdf, cardCyclePdf } from "../scripts/journeys/fixtures.mjs";

// PDF statements (v3.92.0). Invented lines, laid out the way pdf.js reports them.
function L(page, y, cells, raw){ return { page: page, y: y, cells: cells.map(function(c){ return { x: c[0], x2: c[1], s: c[2] }; }), raw: raw && raw.map(function(c){ return { x: c[0], x2: c[1], s: c[2] }; }) }; }

test("dates and amounts as statements print them", function(){
  assert.deepEqual(leadingDate("13 Jul Direct Credit FERN"), { day: 13, month: 7, year: null, rest: "Direct Credit FERN" });
  assert.equal(leadingDate("Oct 3").month, 10);
  assert.equal(leadingDate("04/02/2026 X").year, 2026);
  assert.equal(leadingDate("Nothing here"), null);
  assert.deepEqual(moneyOf("1,234.50 CR"), { value: 1234.5, neg: false, cr: true, dr: false });
  assert.equal(moneyOf("-$40.00").neg, true);
  assert.equal(moneyOf("Page 2"), null);
});

// The shared number parser (roadmap item 268): a statement that prints a whole-dollar
// amount is an amount, not a word — but a bare integer with no money marker is still a
// year or a reference number, not money.
test("a whole-dollar amount with a marker is money; a bare integer is not", function(){
  assert.deepEqual(moneyOf("$45"), { value: 45, neg: false, cr: false, dr: false });
  assert.deepEqual(moneyOf("(45)"), { value: 45, neg: true, cr: false, dr: false });
  assert.deepEqual(moneyOf("45 CR"), { value: 45, neg: false, cr: true, dr: false });
  assert.deepEqual(moneyOf("45-"), { value: 45, neg: true, cr: false, dr: false });
  assert.deepEqual(moneyOf("$1,234"), { value: 1234, neg: false, cr: false, dr: false });
  assert.equal(moneyOf("45"), null);
  assert.equal(moneyOf("2026"), null);
  assert.equal(moneyOf("12.3.4"), null);
});

test("a bank statement: columns from the header, amounts on the line below, years from the period", function(){
  var lines = [
    L(1, 800, [[60, 160, "Statement period 25 Jun 2026 to 24 Sep 2026"]]),
    L(1, 700, [[58, 78, "Date"], [90, 140, "Transaction"], [362, 383, "Debit"], [411, 433, "Credit"], [499, 528, "Balance"]]),
    L(1, 680, [[58, 160, "25 Jun 2026 OPENING BALANCE"], [502, 528, "50.00 CR"]]),
    L(1, 660, [[58, 200, "13 Jul Direct Credit BANK ONE"]]),
    L(1, 650, [[90, 130, "DIVIDEND"], [418, 433, "20.00"], [502, 528, "70.00 CR"]]),
    L(1, 630, [[58, 200, "22 Jul Transfer To Savings"]]),
    L(1, 620, [[90, 150, "App"], [348, 383, "60.00"], [502, 528, "10.00 CR"]]),
    // A margin note printed flush against the date.
    L(1, 600, [[20, 200, "ZZ1 0303 V06.0004 Aug Card Fern Cafe"], [365, 383, "4.50"], [502, 528, "5.50 CR"]],
      [[20, 58, "ZZ1 0303 V06.00"], [58, 200, "04 Aug Card Fern Cafe"], [365, 383, "4.50"], [502, 528, "5.50 CR"]]),
    L(1, 580, [[58, 200, "24 Sep 2026 CLOSING BALANCE"], [502, 528, "5.50 CR"]]),
    L(1, 40, [[280, 320, "Page 1 of 1"]])
  ];
  var r = statementFromLines(lines);
  assert.deepEqual(r.rows.map(function(x){ return [x.date, x.debit, x.credit, x.balance]; }), [
    ["2026-07-13", 0, 20, 70], ["2026-07-22", 60, 0, 10], ["2026-08-04", 4.5, 0, 5.5]
  ]);
  assert.equal(r.rows[0].description, "Direct Credit BANK ONE DIVIDEND");
  var csv = parseCsv(statementCsv(r.rows));
  assert.deepEqual(csv[0], ["Date", "Description", "Debit", "Credit", "Balance"]);
  assert.deepEqual(csv[2], ["2026-07-22", "Transfer To Savings App", "60.00", "", "10.00"]);
});

test("a card listing: Withdrawal/Deposit columns, signed amounts, a month heading for the year", function(){
  var lines = [
    L(1, 700, [[50, 70, "Date"], [138, 190, "Description"], [382, 425, "Withdrawal"], [469, 500, "Deposit"]]),
    L(1, 680, [[50, 100, "12 Oct 2026"], [136, 250, "FERN CAFE EXAMPLETON AUS"], [394, 425, "-$5.50"]]),
    L(1, 660, [[50, 100, "12 Oct 2026"], [136, 250, "REFUND SHOP ONE"], [474, 500, "$19.99"]]),
    L(1, 640, [[32, 80, "Nov 2025"]]),
    L(1, 620, [[32, 60, "Nov 6"], [136, 250, "Purchase at BANK ONE"], [394, 425, "-$12.00"]])
  ];
  var r = statementFromLines(lines);
  assert.deepEqual(r.rows.map(function(x){ return [x.date, x.debit, x.credit]; }), [["2026-10-12", 5.5, 0], ["2026-10-12", 0, 19.99], ["2025-11-06", 12, 0]]);
});

test("pdf.js text runs back into lines", function(){
  var items = [
    { str: "Date", transform: [1, 0, 0, 1, 50, 700], width: 20 },
    { str: "12 Oct", transform: [1, 0, 0, 1, 50, 680.5], width: 25 },
    { str: " 2026", transform: [1, 0, 0, 1, 75, 680.5], width: 20 },
    { str: "FERN", transform: [1, 0, 0, 1, 136, 681], width: 20 },
    { str: "Balance", transform: [1, 0, 0, 1, 499, 700.4], width: 30 }
  ];
  var l = linesOf(items, 1);
  assert.equal(l.length, 2);
  assert.deepEqual(l[0].cells.map(function(c){ return c.s; }), ["Date", "Balance"]);
  assert.deepEqual(l[1].cells.map(function(c){ return c.s; }), ["12 Oct 2026", "FERN"]);
});

test("a property manager's statement fills the form, and adds up to what reached you", function(){
  var lines = [
    L(1, 620, [[500, 540, "3 Mar 2026"]]),
    L(1, 580, [[424, 470, "Money In"], [507, 545, "$2,000.00"]]),
    L(1, 520, [[424, 480, "You Received"], [507, 545, "$1,700.50"]]),
    L(1, 460, [[28, 140, "Details"], [472, 512, "Money Out"], [533, 570, "Money In"]]),
    L(1, 380, [[28, 300, "Rent paid to 6/03/2026 (previously paid to 27/02/2026)"], [538, 570, "$500.00"]]),
    L(1, 370, [[28, 300, "Rent paid to 13/03/2026 (previously paid to 6/03/2026)"], [538, 570, "$500.00"]]),
    L(1, 360, [[28, 300, "Rent paid to 20/03/2026"], [538, 570, "$500.00"]]),
    L(1, 350, [[28, 300, "Rent paid to 27/03/2026"], [538, 570, "$500.00"]]),
    L(1, 340, [[28, 200, "Water usage recovered"], [545, 570, "$80.00"]]),
    L(1, 330, [[28, 200, "Management Fee *"], [484, 512, "$120.00"]]),
    L(1, 320, [[28, 200, "Water and sewerage services"], [484, 512, "$190.00"]]),
    L(1, 310, [[28, 200, "Smoke alarm service"], [490, 512, "$64.00"]]),
    L(1, 300, [[28, 200, "Total"], [484, 512, "$374.00"], [531, 570, "$2,080.00"]]),
    L(1, 250, [[28, 200, "Statement Fee *"], [493, 512, "$5.50"]]),
    L(1, 240, [[28, 300, "Withdrawal by EFT to owner"], [478, 512, "$1,700.50"]])
  ];
  var r = agentStatementFromLines(lines);
  assert.equal(r.date, "2026-03-03");
  assert.equal(r.rent, 2000);
  assert.equal(r.water, 80);
  assert.equal(r.fees, 125.5);
  assert.equal(r.waterRates, 190);
  assert.deepEqual(r.others, [{ what: "Smoke alarm service", amount: 64 }]);
  assert.equal(r.received, 1700.5);
  assert.equal(Math.round((r.rent + r.water - r.fees - r.waterRates - 64) * 100) / 100, 1700.5);
});

// v3.208.0 (item 240): the main import sends a property manager's statement to the property's form — never a bank's.
test("a property manager's statement is told apart from a bank statement, and finds its property", function(){
  var pm = [
    L(1, 580, [[424, 470, "Money In"], [507, 545, "$900.00"]]),
    L(1, 520, [[424, 480, "You Received"], [507, 545, "$840.00"]]),
    L(1, 460, [[28, 140, "Details"], [472, 512, "Money Out"], [533, 570, "Money In"]]),
    L(1, 380, [[28, 300, "Rent paid to 6/03/2026"], [538, 570, "$900.00"]]),
    L(1, 330, [[28, 200, "Management Fee *"], [484, 512, "$60.00"]])
  ];
  assert.equal(isAgentStatement(agentStatementFromLines(pm)), true);
  // A bank statement with the same column names, rent arriving and a bank fee: no agency fee, no "you received".
  var bank = [
    L(1, 700, [[58, 78, "Date"], [90, 140, "Description"], [362, 400, "Money Out"], [411, 450, "Money In"], [499, 528, "Balance"]]),
    L(1, 680, [[58, 200, "3 Mar 2026 Rent from tenant"], [420, 450, "$450.00"], [502, 528, "$1,450.00"]]),
    L(1, 660, [[58, 200, "4 Mar 2026 Account fee"], [370, 400, "$5.00"], [502, 528, "$1,445.00"]])
  ];
  assert.equal(isAgentStatement(agentStatementFromLines(bank)), false);
  assert.equal(isAgentStatement(agentStatementFromLines([])), false);
  var props = [{ id: "a", what: "1 Example St" }, { id: "b", what: "22 Sample Rd" }];
  assert.equal(propertyNamedIn("Statement for 22 Sample Rd, Townsville", props).id, "b");
  assert.equal(propertyNamedIn("Statement for 1 example st.", props).id, "a", "case and punctuation don't matter");
  assert.equal(propertyNamedIn("Statement for 122 Sample Rd", props), null, "a longer number isn't a match");
  assert.equal(propertyNamedIn("Nothing about either", props), null);
});

// v3.149.1: a card statement whose headers read "Date of / Transaction" and "Credits (-)", and a
// card statement with one unsigned amount per line. Invented, like the others.
test("a card statement: 'Date of' and 'Credits (-)' are the columns; purchases are money out, payments in", function(){
  var lines = [
    L(1, 800, [[60, 200, "Credit Limit"], [300, 340, "9,000"], [400, 520, "Minimum Payment Due"], [530, 560, "50.00"]]),
    L(1, 780, [[60, 160, "Statement From 3 Mar 2026"], [200, 300, "Statement To 02 Apr 2026"]]),
    L(3, 700, [[54, 81, "Date of"], [112, 156, "Description"], [459, 483, "Debits"], [517, 555, "Credits (-)"]]),
    L(3, 690, [[54, 100, "Transaction"]]),
    L(3, 670, [[54, 90, "05 Mar 26"], [112, 300, "FERN CAFE EXAMPLETON AUS"], [460, 483, "12.40"]]),
    L(3, 650, [[54, 90, "14 Mar 26"], [112, 300, "PAYMENT-BPAY-THANK YOU"], [520, 549, "300.00"], [551, 555, "-"]]),
    L(3, 630, [[54, 90, "20 Mar 26"], [112, 300, "BANK ONE SHOP AUS"], [455, 483, "1,034.50"]])
  ];
  var st = statementFromLines(lines);
  assert.equal(st.card, true);
  assert.ok(st.columns && st.columns.debit && st.columns.credit, "both columns found");
  assert.deepEqual(st.rows.map(function(r){ return [r.date, r.debit, r.credit]; }),
    [["2026-03-05", 12.4, 0], ["2026-03-14", 0, 300], ["2026-03-20", 1034.5, 0]]);
});

test("a card statement with one unsigned amount: a purchase, not income; a minus is the payment", function(){
  var lines = [
    L(1, 800, [[60, 200, "Credit limit $5,000"]]),
    L(1, 700, [[58, 160, "02 Apr 2026 Fern Cafe"], [460, 490, "18.00"]]),
    L(1, 680, [[58, 160, "05 Apr 2026 Payment received"], [455, 490, "-200.00"]])
  ];
  var st = statementFromLines(lines);
  assert.deepEqual(st.rows.map(function(r){ return [r.debit, r.credit]; }), [[18, 0], [0, 200]]);
  // The same lines with no sign of a card stay a bank account's reading: unsigned is money in.
  assert.deepEqual(statementFromLines(lines.slice(1)).rows.map(function(r){ return [r.debit, r.credit]; }), [[0, 18], [200, 0]]);
});

// ---------------- The year for dates printed without one (roadmap item 269) ----------------

test("dates without a year say which year was assumed, so the preview can state it and correct it", function(){
  var lines = [
    L(1, 800, [[60, 160, "Statement period 25 Jun 2026 to 24 Jul 2026"]]),
    L(1, 700, [[58, 78, "Date"], [90, 140, "Transaction"], [362, 383, "Debit"], [411, 433, "Credit"], [499, 528, "Balance"]]),
    L(1, 680, [[58, 200, "13 Jul Direct Credit BANK ONE"]]),
    L(1, 670, [[90, 130, "DIVIDEND"], [418, 433, "20.00"], [502, 528, "70.00 CR"]])
  ];
  var r = statementFromLines(lines);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].date, "2026-07-13");
  assert.equal(r.rows[0].assumedYear, 2026);
  assert.deepEqual(r.assumedYears, { "2026": 1 });
  assert.equal(r.assumedYear, 2026);
});

test("across a year boundary each date takes the year the statement's order puts it in", function(){
  var lines = [
    L(1, 800, [[60, 160, "Statement period 28 Dec 2025 to 03 Jan 2026"]]),
    L(1, 700, [[58, 78, "Date"], [90, 140, "Transaction"], [362, 383, "Debit"], [411, 433, "Credit"], [499, 528, "Balance"]]),
    L(1, 680, [[58, 200, "28 Dec Shop One"]]),
    L(1, 670, [[90, 130, "Groceries"], [362, 383, "45.20"], [502, 528, "100.00 CR"]]),
    L(1, 650, [[58, 200, "03 Jan Shop Two"]]),
    L(1, 640, [[90, 130, "Groceries"], [362, 383, "12.00"], [502, 528, "88.00 CR"]])
  ];
  var r = statementFromLines(lines);
  assert.deepEqual(r.rows.map(function(x){ return [x.date, x.assumedYear]; }), [["2025-12-28", 2025], ["2026-01-03", 2026]]);
  assert.deepEqual(r.assumedYears, { "2025": 1, "2026": 1 });
  // Two years assumed, so no single year to offer as a correction.
  assert.equal(r.assumedYear, null);
});

test("a date printed with its year is never an assumed one", function(){
  var lines = [
    L(1, 700, [[58, 78, "Date"], [90, 140, "Transaction"], [362, 383, "Debit"], [411, 433, "Credit"], [499, 528, "Balance"]]),
    L(1, 680, [[58, 200, "13 Jul 2026 Direct Credit BANK ONE"]]),
    L(1, 670, [[90, 130, "DIVIDEND"], [418, 433, "20.00"], [502, 528, "70.00 CR"]])
  ];
  var r = statementFromLines(lines);
  assert.equal(r.rows[0].date, "2026-07-13");
  assert.equal(r.rows[0].assumedYear, null);
  assert.equal(r.assumedYears, null);
  assert.equal(r.assumedYear, null);
});

// Item 291: a yearless statement with nothing to date it — no statement period, no
// month heading, no full date anywhere — has its year unknown, even though the rows
// still have to be placed somewhere (the current calendar year) to be readable at
// all. The preview shows the year as unknown instead of presenting that fallback
// as fact.
test("a yearless statement with nothing to date it has its year unknown", function(){
  var lines = [
    L(1, 700, [[58, 78, "Date"], [90, 140, "Transaction"], [362, 383, "Debit"], [411, 433, "Credit"], [499, 528, "Balance"]]),
    L(1, 680, [[58, 200, "13 Jul Direct Credit BANK ONE"]]),
    L(1, 670, [[90, 130, "DIVIDEND"], [418, 433, "20.00"], [502, 528, "70.00 CR"]])
  ];
  var r = statementFromLines(lines);
  assert.equal(r.rows.length, 1);
  assert.equal(r.yearUnknown, true);
  // The row is still placed — with the year before the current one, which is what
  // placeYear falls back to with nothing to anchor on — so it can be re-dated once
  // the person picks a year; the unknown flag is what the preview shows.
  assert.equal(r.rows[0].date, (new Date().getFullYear() - 1) + "-07-13");
  assert.equal(r.rows[0].assumedYear, new Date().getFullYear() - 1);
  assert.equal(r.assumedYear, new Date().getFullYear() - 1);
  // The same rows under a month heading are dated, not unknown.
  var headed = [
    L(1, 720, [[60, 160, "Jul 2026"]]),
    L(1, 700, [[58, 78, "Date"], [90, 140, "Transaction"], [362, 383, "Debit"], [411, 433, "Credit"], [499, 528, "Balance"]]),
    L(1, 680, [[58, 200, "13 Jul Direct Credit BANK ONE"]]),
    L(1, 670, [[90, 130, "DIVIDEND"], [418, 433, "20.00"], [502, 528, "70.00 CR"]])
  ];
  assert.equal(statementFromLines(headed).yearUnknown, false);
});

test("the bundled PDF decoder reads bank statement bytes into dated debits and credits", async t => {
  // PDF.js constructs a matrix when loading its renderer. Extracting text never uses it.
  if(typeof globalThis.DOMMatrix === "undefined"){
    globalThis.DOMMatrix = class DOMMatrix {};
    t.after(() => { delete globalThis.DOMMatrix; });
  }
  const bytes = new Uint8Array(statementPdf());
  const { rows } = statementFromLines(await pdfLines(bytes));
  assert.deepEqual(rows.map(({ date, description, debit, credit, balance }) => [date, description, debit, credit, balance]), [
    ["2026-10-03", "FERN CAFE", 18.40, 0, 1981.60],
    ["2026-10-09", "CITY WATER", 92.15, 0, 1889.45],
    ["2026-10-15", "EMPLOYER A PAY", 0, 1250, 3139.45],
    ["2026-10-20", "GREEN GROCER", 61.30, 0, 3078.15]
  ]);
});

test("a card uses the verified printed cycle despite an earlier purchase date", async () => {
  const pdfjs = await import("../vendor/pdfjs/pdf.min.mjs");
  const lines = await pdfLines(new Uint8Array(cardCyclePdf()), pdfjs);
  const result = statementFromLines(lines);
  assert.deepEqual(result.cardCycle, { start:"2025-03-16", end:"2025-04-14" });
  assert.equal(result.rows[0].date, "2025-03-14");
  const changed = lines.map(line => ({ ...line, cells:line.cells.map(cell =>
    cell.s === "280.00" ? { ...cell, s:"290.00" } : cell) }));
  const partial = statementFromLines(changed);
  assert.equal(partial.cardCycle, null, "unbalanced extraction needs manual review");
  assert.deepEqual(partial.cardPeriod, result.cardCycle, "the printed dates remain valid");
  const inline = [L(1, 780, [[60, 400, "Billing period: 28 Apr 2025 to 29 May 2025"]])];
  assert.deepEqual(statementFromLines(inline).cardPeriod, { start:"2025-04-28", end:"2025-05-29" });
  inline.push(L(1, 760, [[60,400,"Billing period: 29 Apr 2025 to 30 May 2025"]]));
  assert.equal(statementFromLines(inline).cardPeriod, null, "ambiguous printed periods require confirmation");
});

test("card terms distinguish the closing balance, due date and minimum payment", () => {
  const lines = [
    L(1, 780, [[50,125,"Credit limit"]]),
    L(1, 762, [[50,420,"Statement period 8 May 2026 to 7 Jun 2026"]]),
    L(1, 744, [[50,190,"Closing balance: $950.00"]]),
    L(1, 726, [[50,190,"Payment due date: 12 Jun 26"]]),
    L(1, 708, [[50,190,"Minimum payment due: $25.00"]]),
  ];
  assert.deepEqual(statementFromLines(lines).cardRepayment, { due:"2026-06-12", balance:950, minimum:25 });
  lines.push(L(1, 690, [[50,190,"Payment due date: 13 Jun 26"]]));
  assert.equal(statementFromLines(lines).cardRepayment.due,null,"conflicting dates require confirmation");
});
