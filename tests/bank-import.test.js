import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
  detectDateOrder, parseBankDate, parseBankAmount, looksLikeHeaderRow, detectColumns,
  normaliseDescription, transactionKey, parseBankCsv, bankImportSummary, parseDiagnosis, matchPlannedEventPayments, matchPurchaseBillPayments
} from "../src/calc/bank-import.js";
import { parseCsv } from "../src/lib/backup.js";
import { detectCsvDelimiter } from "../src/calc/importparse.js";

test("review matches a split purchase by the whole charge, preserving its allocations and receipt", function(){
  const parts = [
    {id:"pet-food",splitGroup:"pet-purchase",splitWhat:"Example Pets",date:"2026-11-02",amount:75,what:"Food",account:"Card A",linkedExpenseId:"food",
      receipts:[{id:"example-invoice",name:"Example invoice.pdf"}]},
    {id:"pet-toy",splitGroup:"pet-purchase",splitWhat:"Example Pets",date:"2026-11-02",amount:25,what:"Toys",account:"Card A",linkedExpenseId:"toy"}
  ];
  const statement = (amount, existing=parts, account="Card A") => parseBankCsv(
    [["Date","Description","Debit"],["2026-11-03","EXAMPLE PETS",String(amount)]],{existing,account,reviewMatches:true}).rows[0];
  const match = statement(100);
  assert.equal(match.possibleDuplicate,true);
  assert.equal(match.matched.kind,undefined);
  assert.deepEqual(match.matched.partIds,["pet-food","pet-toy"]);
  assert.deepEqual(match.matched.parts.map(p=>[p.line,p.amount]),[["food",75],["toy",25]]);
  assert.equal(match.matched.receipts[0].id,"example-invoice");
  assert.equal(statement(101).matched.kind,"split-review");
  assert.equal(statement(100,parts,"Card B").possibleDuplicate,false);
  assert.equal(statement(100,[parts[0],{...parts[1],date:"2026-11-01"}]).possibleDuplicate,false);
  assert.equal(statement(100,[...parts,...parts.map(t=>({...t,id:t.id+"-again",splitGroup:"other"}))]).matched.candidates.length,2);
  const posted = statement(100,parts.map(t=>({...t,date:"2026-11-03",bankWhat:"EXAMPLE PETS",matched:true})));
  assert.equal(posted.duplicate,true);
  assert.deepEqual(posted.duplicateSplitPartIds,["pet-food","pet-toy"]);
});

test("a hand-logged payment on a card is flagged when the card's statement brings it in", function(){
  // Item 274: a card bill confirmed in Catch up is a hand-logged transaction on the card (no
  // description, like every logExpenseTransaction). The card's statement must still flag it, so
  // it isn't counted twice — matched on the card it was logged on, not another card's.
  const existing = [{ id: "hand-card", date: "2026-11-02", amount: 85, what: "", account: "Card A", linkedExpenseId: "internet" }];
  const row = (account) => parseBankCsv(
    [["Date", "Description", "Debit"], ["2026-11-02", "WAVELINK BROADBAND", "85"]], { existing, account }).rows[0];
  assert.equal(row("Card A").possibleDuplicate, true);
  assert.equal(row("Card B").possibleDuplicate, false);
  assert.equal(parseBankCsv(
    [["Date", "Description", "Debit"], ["2026-11-02", "WAVELINK BROADBAND", "85"]], { existing }).rows[0].possibleDuplicate, true);
});

test("a purchase bill suggestion needs a distinctive description, exact balance, date and compatible account", function(){
  const bill = {id:"home", cost:"legal", name:"Conveyancing", date:"2026-11-04", accountId:"saver", remaining:950.25};
  const row = {row:1, direction:"debit", date:"2026-11-03", description:"Pay Anyone Example Solicitor ref 112", amount:950.25};
  assert.equal(matchPurchaseBillPayments([row], [bill], "saver").get(1), bill);
  assert.equal(matchPurchaseBillPayments([row], [bill], "other").size, 0);
  assert.equal(matchPurchaseBillPayments([row], [bill]).size, 0);
  assert.equal(matchPurchaseBillPayments([row], [{...bill, accountId:""}]).size, 1);
  for(const extra of [{description:"Example invoice payment"}, {amount:950.24}, {date:"2026-10-20"},
    {direction:"credit"}, {duplicate:true}, {possibleDuplicate:true}]){
    assert.equal(matchPurchaseBillPayments([{...row,...extra}], [bill], "saver").size, 0);
  }
  assert.equal(matchPurchaseBillPayments([row], [{...bill,name:"Final invoice payment"}], "saver").size, 0);
});

test("purchase bill suggestions require a unique pairing across both bills and debits", function(){
  const bill = {id:"home", cost:"search", name:"Title searches", date:"2026-11-04", remaining:450};
  const row = {row:1, direction:"debit", date:"2026-11-03", description:"Example Title Search", amount:450};
  assert.deepEqual([...matchPurchaseBillPayments([row, {...row,row:2,amount:30}], [bill])], [[1,bill]]);
  assert.equal(matchPurchaseBillPayments([row], [bill,{...bill,id:"second-home"}]).size, 0);
  assert.equal(matchPurchaseBillPayments([row,{...row,row:2}], [bill]).size, 0);
});

test("a Buying cost can match its invoice supplier and full outstanding balance", function(){
  const cost = { id:"buying", cost:"legal", name:"Conveyancing", supplier:"Example Partners Pty Ltd",
    date:"2026-10-12", dateKind:"invoice", accountId:"everyday", remaining:900 };
  const row = { row:1, direction:"debit", description:"PAYMENT EXAMPLE PARTNERS 0130", date:"2026-11-02", amount:900 };
  const matches = (r,bills=[cost],account="everyday") => matchPurchaseBillPayments([r],bills,account);
  assert.equal(matches(row).get(1),cost);
  for(const extra of [{amount:300},{date:"2026-10-09"},{date:"2026-11-18"},{description:"SAMPLE PARTNERS"}]){
    assert.equal(matches({...row,...extra}).size,0);
  }
  assert.equal(matches(row,[cost],"other").size,0);
  assert.equal(matches(row,[cost,{...cost,id:"settled",name:"Example Partners",date:"2026-11-04",dateKind:undefined}]).size,0);
});

// The fixtures below are shaped like the real exports, not like an ideal CSV: the point of this
// module is the shapes it survives, so a test written against a tidy file tests nothing.

// CommBank: no header row at all, date / signed amount / description / running balance.
var COMMBANK = [
  "02/09/2026,-45.20,\"GROCERMART 1234 EXAMPLETON NS\",1250.30",
  "03/09/2026,-12.50,\"CAFE MILANO\",1237.80",
  "15/09/2026,-1890.00,\"RENT PAYMENT\",-652.20",
  "16/09/2026,+4200.00,\"SALARY ACME PTY LTD\",3547.80"
].join("\n");

// A Debit/Credit-split export with a header, unsigned values in each column.
var SPLIT = [
  "Date,Transaction Details,Debit,Credit,Balance",
  "01/08/2026,COLES EXPRESS 5521,88.40,,4100.00",
  "04/08/2026,SPOTIFY P2B3C4,13.99,,4086.01",
  "10/08/2026,REFUND QANTAS,,220.00,4306.01"
].join("\n");

test("a headerless export is not mistaken for a headed one", function(){
  var rows = parseCsv(COMMBANK);
  assert.equal(looksLikeHeaderRow(rows[0]), false, "row 0 here is a real transaction");
  var parsed = parseBankCsv(rows);
  assert.equal(parsed.rows.length, 4, "eating row 0 as a header would silently drop a transaction");
});

test("a headed export finds its columns by name", function(){
  var rows = parseCsv(SPLIT);
  assert.equal(looksLikeHeaderRow(rows[0]), true);
  var cols = detectColumns(rows);
  assert.equal(cols.date, 0);
  assert.equal(cols.description, 1);
  assert.equal(cols.debit, 2);
  assert.equal(cols.credit, 3);
});

test("DD/MM is the default, because in this country it is", function(){
  // 03/04/2026 has no proof either way. Reading it as 3 March moves a third of a year's spending
  // into the wrong months and nothing about the result looks wrong.
  assert.equal(parseBankDate("03/04/2026", detectDateOrder(["03/04/2026"])), "2026-04-03");
});

test("a date above 12 in the first position proves DD/MM for the whole file", function(){
  assert.equal(detectDateOrder(["02/09/2026", "15/09/2026", "03/04/2026"]), "DMY");
});

test("a date above 12 in the SECOND position proves MM/DD, and only that overrides the default", function(){
  assert.equal(detectDateOrder(["09/02/2026", "04/17/2026"]), "MDY");
  assert.equal(parseBankDate("04/17/2026", "MDY"), "2026-04-17");
  // ...and a file that proves both ways is self-contradictory, so it falls back to local order
  // rather than trusting whichever won a count.
  assert.equal(detectDateOrder(["15/09/2026", "04/17/2026"]), "DMY");
});

test("parseBankDate reads ISO, named months and 2-digit years", function(){
  assert.equal(parseBankDate("2026-09-02", "DMY"), "2026-09-02");
  assert.equal(parseBankDate("15 Mar 2026", "DMY"), "2026-03-15");
  assert.equal(parseBankDate("15-Mar-26", "DMY"), "2026-03-15");
  assert.equal(parseBankDate("Mar 15, 2026", "DMY"), "2026-03-15");
  assert.equal(parseBankDate("02.09.2026", "DMY"), "2026-09-02");
});

test("an impossible date is rejected rather than rolled forward", function(){
  // new Date(2026, 1, 31) is 3 March. A rolled-over date is a wrong date that looks right.
  assert.equal(parseBankDate("31/02/2026", "DMY"), null);
  assert.equal(parseBankDate("32/01/2026", "DMY"), null);
  assert.equal(parseBankDate("not a date", "DMY"), null);
});

test("parseBankAmount handles the three ways banks write a negative", function(){
  assert.equal(parseBankAmount("-1234.56"), -1234.56);
  assert.equal(parseBankAmount("(1,234.56)"), -1234.56);
  assert.equal(parseBankAmount("$1,234.56"), 1234.56);
  assert.equal(parseBankAmount("88.40"), 88.40);
  assert.equal(parseBankAmount(""), null);
  assert.equal(parseBankAmount("   "), null);
});

test("a signed Amount column keeps its own sign", function(){
  var parsed = parseBankCsv(parseCsv(COMMBANK));
  var byDesc = {};
  parsed.rows.forEach(function(r){ byDesc[r.description] = r; });
  assert.equal(byDesc["GROCERMART 1234 EXAMPLETON NS"].direction, "debit");
  assert.equal(byDesc["GROCERMART 1234 EXAMPLETON NS"].amount, 45.20);
  assert.equal(byDesc["SALARY ACME PTY LTD"].direction, "credit", "+4200 is money in, not a $4,200 purchase");
  assert.equal(byDesc["SALARY ACME PTY LTD"].amount, 4200);
});

test("a Debit/Credit pair takes its sign from the column, not the value", function(){
  var parsed = parseBankCsv(parseCsv(SPLIT));
  assert.equal(parsed.rows.length, 3);
  var refund = parsed.rows.find(function(r){ return /REFUND/.test(r.description); });
  assert.equal(refund.direction, "credit");
  assert.equal(refund.amount, 220);
  var coles = parsed.rows.find(function(r){ return /COLES/.test(r.description); });
  assert.equal(coles.direction, "debit", "88.40 in a Debit column is money out even though it's written positive");
});

test("an unsigned single Amount column reads as spending", function(){
  // Some exports put the direction in a Transaction Type column this parser doesn't model. On a
  // statement, unsigned means spending far more often than not — and the review screen can correct
  // the exceptions, which it can't do if the row was silently dropped instead.
  var rows = parseCsv(["Date,Description,Amount", "02/09/2026,COLES,88.40"].join("\n"));
  var parsed = parseBankCsv(rows);
  assert.equal(parsed.rows[0].direction, "debit");
});

test("the running-balance column is not mistaken for the amount", function(){
  // Both are numeric in every row, so "most numeric column wins" picks whichever comes first.
  var parsed = parseBankCsv(parseCsv(COMMBANK));
  var rent = parsed.rows.find(function(r){ return /RENT/.test(r.description); });
  assert.equal(rent.amount, 1890, "1890 is the amount; -652.20 is the balance it left behind");
});

test("the description column is the longest free text, not merely the most", function(){
  // A NAB-shaped export: an account number column is text in every row too, and shorter.
  var rows = parseCsv([
    "Date,Amount,Account Number,Transaction Type,Transaction Details",
    "02/09/2026,-45.20,084-123 55512345,EFTPOS DEBIT,GROCERMART 1234 EXAMPLETON NSW AU"
  ].join("\n"));
  var parsed = parseBankCsv(rows);
  assert.equal(parsed.rows[0].description, "GROCERMART 1234 EXAMPLETON NSW AU");
});

test("re-importing the same file flags every row as a duplicate, not none and not some", function(){
  // The normal case, not the edge case: you export "last 3 months" every month.
  var rows = parseCsv(COMMBANK);
  var first = parseBankCsv(rows);
  var committed = first.rows.map(function(r){
    return { date: r.date, amount: r.direction === "debit" ? r.amount : -r.amount, what: r.description };
  });
  var second = parseBankCsv(rows, { existing: committed });
  assert.equal(second.rows.filter(function(r){ return r.duplicate; }).length, 4);
  assert.equal(bankImportSummary(second).newSpend, 0);
});

test("two genuinely identical purchases on one day both survive a re-import", function(){
  // They collapse to one duplicate key, so a naive `has this key` check would drop the second
  // coffee forever. The count matters, not just the presence.
  var text = ["01/09/2026,-4.50,COFFEE", "01/09/2026,-4.50,COFFEE"].join("\n");
  var parsed = parseBankCsv(parseCsv(text));
  assert.equal(parsed.rows.length, 2);
  assert.deepEqual(parsed.rows.map(function(r){ return r.duplicate; }), [false, false]);
  // With only ONE of them already logged, the first reads as a duplicate and the second as new.
  var withOne = parseBankCsv(parseCsv(text), { existing: [{ date: "2026-09-01", amount: 4.50, what: "COFFEE" }] });
  assert.deepEqual(withOne.rows.map(function(r){ return r.duplicate; }), [true, false]);
});

test("duplicate matching ignores punctuation and case in the description", function(){
  assert.equal(normaliseDescription("GROCERMART 1234  EXAMPLETON-NS"), "grocermart 1234 exampleton ns");
  assert.equal(
    transactionKey("2026-09-02", -45.2, "GROCERMART 1234 EXAMPLETON NS"),
    transactionKey("2026-09-02", 45.2, "grocermart  1234, exampleton ns")
  );
});

test("a file with no readable date or amount column reports headerOk:false, not zero rows", function(){
  // Two different failures — "this isn't a bank export" and "every row had a problem" — that
  // deserve different messages in the preview.
  var parsed = parseBankCsv(parseCsv("Notes,Comment\nhello,world"));
  assert.equal(parsed.headerOk, false);
  assert.equal(parsed.rows.length, 0);
});

test("unreadable rows are reported with their row number, not silently dropped", function(){
  var parsed = parseBankCsv(parseCsv([
    "Date,Description,Amount",
    "02/09/2026,COLES,-88.40",
    "not-a-date,MYSTERY,-10.00",
    "04/09/2026,NO AMOUNT,"
  ].join("\n")));
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.errors.length, 2);
  assert.deepEqual(parsed.errors.map(function(e){ return e.row; }), [3, 4]);
});

test("blank lines and $0 statement artifacts are skipped without becoming errors", function(){
  var parsed = parseBankCsv(parseCsv([
    "Date,Description,Amount",
    "02/09/2026,COLES,-88.40",
    ",,",
    "03/09/2026,BALANCE CARRIED FORWARD,0.00"
  ].join("\n")));
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.errors.length, 0, "a blank line is not a problem worth reporting");
});

test("the summary names the range, the spend, and how it read the dates", function(){
  var parsed = parseBankCsv(parseCsv(COMMBANK));
  var s = bankImportSummary(parsed);
  assert.equal(s.total, 4);
  assert.equal(s.newSpend, 3);
  assert.ok(Math.abs(s.newSpendAmount - (45.20 + 12.50 + 1890.00)) < 1e-9);
  assert.equal(s.credits, 1);
  assert.equal(s.firstDate, "2026-09-02");
  assert.equal(s.lastDate, "2026-09-16");
  assert.equal(s.dateOrder, "DMY", "stated, because it's the decision most likely to be silently wrong");
});

test("the future-dates flag tolerates a few pending entries but catches a misread", function(){
  // A statement carrying next week's scheduled direct debit is normal; one reaching months out is
  // what 03/04 read as March looks like when the file was exported in April.
  var soon = parseBankCsv(parseCsv(["Date,Description,Amount", "02/09/2026,COLES,-88.40"].join("\n")));
  assert.equal(bankImportSummary(soon).hasFutureDates, false);
  var farOut = parseBankCsv(parseCsv(["Date,Description,Amount", "02/09/2099,COLES,-88.40"].join("\n")));
  assert.equal(bankImportSummary(farOut).hasFutureDates, true);
});

test("a purchase already logged BY HAND is not imported a second time", function(){
  // The bug this exists to prevent, and the one that matters most: logExpenseTransaction() leaves
  // `what` blank on purpose so a linked row shows its budget line's name. So the person this whole
  // feature is for — someone who has been logging by hand and now imports instead — would
  // re-import everything they'd already logged, and watch their spending silently double.
  var handLogged = [{ id: "t1", date: "2026-09-02", amount: 45.20, what: "", linkedExpenseId: "e1" }];
  var parsed = parseBankCsv(parseCsv('02/09/2026,-45.20,"GROCERMART 1234 EXAMPLETON NS",1250.30'), { existing: handLogged });
  assert.equal(parsed.rows[0].duplicate, false, "not a certain duplicate — the descriptions don't match");
  assert.equal(parsed.rows[0].possibleDuplicate, true, "but the date and amount do, which is all the evidence there is");
  assert.equal(bankImportSummary(parsed).newSpend, 0, "so it is not counted as new spending");
  assert.equal(bankImportSummary(parsed).possibleDuplicates, 1);
});

test("a possible duplicate is consumed per match, not treated as a blanket rule", function(){
  // Two hand-logged $20 rows on one day absorb two bank rows; a third is genuinely new.
  var handLogged = [
    { id: "t1", date: "2026-09-02", amount: 20, what: "" },
    { id: "t2", date: "2026-09-02", amount: 20, what: "" }
  ];
  var parsed = parseBankCsv(parseCsv([
    "02/09/2026,-20.00,SHOP A",
    "02/09/2026,-20.00,SHOP B",
    "02/09/2026,-20.00,SHOP C"
  ].join("\n")), { existing: handLogged });
  assert.deepEqual(parsed.rows.map(function(r){ return r.possibleDuplicate; }), [true, true, false]);
});

test("an exact duplicate is never also counted as a possible one", function(){
  // Double-counting the same row in two buckets would overstate what's being skipped.
  var existing = [{ id: "t1", date: "2026-09-02", amount: 45.20, what: "GROCERMART 1234 EXAMPLETON NS" }];
  var parsed = parseBankCsv(parseCsv('02/09/2026,-45.20,"GROCERMART 1234 EXAMPLETON NS",1250.30'), { existing: existing });
  assert.equal(parsed.rows[0].duplicate, true);
  assert.equal(parsed.rows[0].possibleDuplicate, false);
});

test("exact matches respect the account and direction, and a receipt purchase can still be confirmed", () => {
  const rows = parseCsv("Date,Description,Debit,Credit\n2026-09-02,Example Store,45,");
  const logged = { id:"example", date:"2026-09-02", amount:45, what:"Example Store", account:"Card A" };
  const read = (transaction, account) => parseBankCsv(rows, { existing:[transaction], account }).rows[0];
  assert.equal(read(logged,"Card A").duplicate, true);
  assert.equal(read(logged,"Card B").duplicate, false);
  assert.equal(read(logged,"Card B").possibleDuplicate, false);
  assert.equal(read({ ...logged, amount:-45 },"Card A").duplicate, false);
  const receipt = { ...logged, receipts:[{ id:"receipt" }] };
  assert.equal(read(receipt,"Card A").matched.id, logged.id);
  assert.equal(read(receipt,"Card A").duplicate, false);
  assert.equal(read({ ...receipt, bankWhat:"Example Store", matched:true },"Card A").duplicate, true);
});

test("a hand-logged row well apart in date, or a different amount, doesn't suppress anything", function(){
  var handLogged = [{ id: "t1", date: "2026-08-20", amount: 45.20, what: "" }, { id: "t2", date: "2026-09-02", amount: 45.10, what: "" }];
  var parsed = parseBankCsv(parseCsv('02/09/2026,-45.20,"GROCERMART",1250.30'), { existing: handLogged });
  assert.equal(parsed.rows[0].possibleDuplicate, false);
  assert.equal(bankImportSummary(parsed).newSpend, 1);
});

test("a credit is kept and labelled, not silently dropped", function(){
  // The app can't tell a $220 refund from a $220 salary instalment, so the parser keeps both and
  // lets the review screen ask. Dropping them in the parser would make that impossible.
  var parsed = parseBankCsv(parseCsv([
    "Date,Transaction Details,Debit,Credit,Balance",
    "01/08/2026,COLES EXPRESS 5521,88.40,,4100.00",
    "10/08/2026,REFUND QANTAS,,220.00,4320.00"
  ].join("\n")));
  var credit = parsed.rows.find(function(r){ return r.direction === "credit"; });
  assert.ok(credit, "the credit survives the parse");
  assert.equal(credit.amount, 220, "carried as a positive magnitude; the direction says which way");
  assert.equal(bankImportSummary(parsed).credits, 1);
  assert.equal(bankImportSummary(parsed).newSpend, 1, "and it is not counted as spending");
});

// ---------------- Naming what a file was missing ----------------
// "Couldn't find a date column and an amount column" was shown whatever was wrong, and is
// misleading for the commonest failure: a file that has a fine amount column and no date.

test("parseDiagnosis names what was missing and what was found", function(){
  // Merchant,Spend,Notes — an amount column and a description, but nothing resembling a date.
  var noDate = detectColumns([["Merchant", "Spend", "Notes"], ["Grocermart", "45.20", "groceries"]]);
  var d = parseDiagnosis(noDate);
  assert.deepEqual(d.missing, ["date"], "only the date is missing — saying 'and an amount' sends the reader the wrong way");
  assert.ok(d.found.indexOf("amount") !== -1);
  assert.equal(d.hasDate, false);
  assert.equal(d.hasAmount, true);

  // Both missing is still both.
  var neither = parseDiagnosis({ hadHeader: true, description: 0 });
  assert.deepEqual(neither.missing, ["date", "amount"]);
  assert.deepEqual(neither.found, ["description"]);

  // A separate debit column counts as having an amount — the file is usable.
  assert.equal(parseDiagnosis({ date: 0, debit: 2 }).hasAmount, true);
  assert.equal(parseDiagnosis({ date: 0, credit: 3 }).hasAmount, true);
  assert.deepEqual(parseDiagnosis({ date: 0, debit: 2 }).missing, []);
  assert.deepEqual(parseDiagnosis({}).missing, ["date", "amount"]);
});

test("an unreadable file hands back the row it read, for the reader to recognise", function(){
  var parsed = parseBankCsv([["Merchant", "Spend", "Notes"], ["Grocermart", "45.20", "groceries"]], { existing: [] });
  assert.equal(parsed.headerOk, false);
  assert.deepEqual(parsed.firstRow, ["Merchant", "Spend", "Notes"],
    "showing the row beats any rule about columns — the reader recognises their own file");
  // Capped, so a 40-column export doesn't paste a wall of text into the panel.
  var wide = parseBankCsv([["a","b","c","d","e","f","g","h"]], { existing: [] });
  assert.equal(wide.firstRow.length, 6);
});

test("a single Amount column with minus signs on some rows reads bare amounts as money in", function(){
  var r = parseBankCsv([["Date", "Description", "Amount"], ["03/05/2026", "FERN CAFE", "-12.40"], ["04/05/2026", "PAYMENT THANK YOU", "300.00"], ["05/05/2026", "BANK ONE FEE", "$-2.00"]]);
  assert.deepEqual(r.rows.map(function(x){ return x.direction; }), ["debit", "credit", "debit"]);
  assert.equal(r.rows[1].amount, 300);
});

// One shared number parser (roadmap item 268): a decimal comma is a decimal point, and a
// number the parser cannot read cleanly is flagged in the preview — not read wrong.
test("a decimal comma in a bank CSV is a decimal point, not a thousands separator", function(){
  var r = parseBankCsv([["Date", "Description", "Amount"], ["03/05/2026", "FERN GROCER", "12,50"], ["04/05/2026", "FERN CAFE", "300,00"]]);
  assert.equal(r.rows.length, 2);
  assert.equal(r.rows[0].amount, 12.5);
  assert.equal(r.rows[1].amount, 300);
  assert.equal(r.errors.length, 0);
});

test("a malformed amount is flagged and the row is left out, with the reason", function(){
  var r = parseBankCsv([["Date", "Description", "Amount"], ["03/05/2026", "FERN GROCER", "12.3.4"], ["04/05/2026", "BANK FEE", "(45.20)"]]);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].amount, 45.2);
  assert.equal(r.rows[0].direction, "debit");
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].row, 2);
  assert.match(r.errors[0].reason, /12\.3\.4/);
  // A malformed amount in a Debit/Credit pair is flagged the same way, not read as the other side.
  var pair = parseBankCsv([["Date", "Description", "Debit", "Credit"], ["03/05/2026", "FERN GROCER", "12.3.4", ""], ["04/05/2026", "PAYMENT", "", "300.00"]]);
  assert.equal(pair.rows.length, 1);
  assert.equal(pair.rows[0].amount, 300);
  assert.equal(pair.errors.length, 1);
  assert.equal(pair.errors[0].row, 2);
});

test("something logged by hand under another name, a few days off, is a possible duplicate", function(){
  var existing = [
    { id: "a", date: "2026-03-03", amount: 47.50, what: "Fern delivery", account: "Card" },
    { id: "b", date: "2026-03-10", amount: 12.00, what: "", account: "Bank One" },
    { id: "c", date: "2026-03-20", amount: -30.00, what: "Refund", account: "Card" }
  ];
  var parsed = parseBankCsv(parseCsv([
    "Date,Description,Amount",
    "04/03/2026,PAYPAL *FERN DELIVERY 4029,-47.50",
    "11/03/2026,FERN CAFE,-12.00",
    "21/03/2026,CRED VOUCHER FERN,+30.00",
    "28/03/2026,FERN CAFE,-47.50"
  ].join("\n")), { existing: existing, account: "Card" });
  var r = parsed.rows;
  assert.equal(r[0].possibleDuplicate, true);
  assert.deepEqual(r[0].matched, { id: "a", date: "2026-03-03", what: "Fern delivery", amount: 47.5 });
  assert.equal(r[1].possibleDuplicate, false, "logged on another account");
  assert.equal(r[2].possibleDuplicate, true, "a refund matches a refund");
  assert.equal(r[3].possibleDuplicate, false, "each logged entry absorbs one bank row only");
});

test("an exact match later in the file keeps its entry from a near match earlier", function(){
  var existing = [{ id: "a", date: "2026-03-05", amount: 20, what: "FERN CAFE" }];
  var parsed = parseBankCsv(parseCsv("Date,Description,Amount\n04/03/2026,BANK ONE ATM,-20.00\n05/03/2026,FERN CAFE,-20.00"), { existing: existing });
  assert.equal(parsed.rows[1].duplicate, true);
  assert.equal(parsed.rows[0].possibleDuplicate, false);
});

test("a near amount the same day is a possible duplicate only with something in common", function(){
  var handLogged = [{ id: "t1", date: "2026-03-11", amount: 64.33, what: "Rideshare to the station" }, { id: "t2", date: "2026-03-11", amount: 18.00, what: "Software plan" }, { id: "t3", date: "2026-03-11", amount: 12.10, what: "" }];
  var parsed = parseBankCsv(parseCsv([
    "Date,Description,Amount",
    '11/03/2026,"RIDESHARE *TRIP EXAMPLE CITY",-64.30',
    '11/03/2026,"EXAMPLE APP OVERSEAS 12.00 USD+FOREIGN FEE AUD 0.54",-18.54',
    '11/03/2026,"FERN CAFE",-12.20'
  ].join("\n")), { existing: handLogged });
  assert.deepEqual(parsed.rows.map(function(r){ return r.possibleDuplicate; }), [true, true, false]);
  assert.equal(parsed.rows[0].matched.what, "Rideshare to the station");
});

// v3.209.1: money received and transfers already logged are in the app too — a bank statement that shows them
// again (a property manager's payment logged from its statement, a transfer typed in) doesn't import them twice.
test("money received and transfers already logged are possible duplicates, matched the way the money moved", function(){
  var received = [{ id: "r1", date: "2026-03-03", amount: 1116, what: "Statement 2026-03-03", account: "Bank One", target: "rent:ip1" }];
  var transfers = [{ id: "x1", date: "2026-03-10", amount: 500, from: "Bank One", to: "Savings" }];
  var csv = function(lines){ return parseCsv(["Date,Description,Amount"].concat(lines).join("\n")); };
  // The statement's payment, a day later at the bank; and the transfer leaving this account.
  var r = parseBankCsv(csv(["04/03/2026,EXAMPLE REALTY OWNER PMT,1116.00", "10/03/2026,TRANSFER TO SAVINGS,-500.00", "12/03/2026,FERN CAFE,-1116.00"]),
    { existing: [], received: received, transfers: transfers, account: "Bank One" }).rows;
  assert.equal(r[0].possibleDuplicate, true);
  assert.deepEqual(r[0].matched, { id: "r1", date: "2026-03-03", what: "Money received: Statement 2026-03-03", amount: 1116, kind: "received" });
  assert.equal(r[1].possibleDuplicate, true);
  assert.equal(r[1].matched.kind, "transfer");
  assert.equal(r[2].possibleDuplicate, false, "money received never matches money going out");
  // The same transfer arriving, on the other account's statement — and not on a third account's.
  var savings = parseBankCsv(csv(["11/03/2026,TRANSFER FROM BANK ONE,+500.00"]), { existing: [], received: received, transfers: transfers, account: "Savings" }).rows;
  assert.equal(savings[0].possibleDuplicate, true);
  var other = parseBankCsv(csv(["04/03/2026,SOMETHING,1116.00", "10/03/2026,SOMETHING,-500.00"]), { existing: [], received: received, transfers: transfers, account: "Card" }).rows;
  assert.equal(other[0].possibleDuplicate, false, "received into another account");
  assert.equal(other[1].possibleDuplicate, false, "a transfer between two other accounts");
  // Too far apart is a different payment.
  var later = parseBankCsv(csv(["20/03/2026,EXAMPLE REALTY OWNER PMT,+1116.00"]), { existing: [], received: received, account: "Bank One" }).rows;
  assert.equal(later[0].possibleDuplicate, false);
});

test("planned payment matches are conservative and leave competing rows for the user", function(){
  const debit = (key, description, amount, date = "2026-11-15") => ({key, rows:[{ direction:"debit", description, amount, date }]});
  const sofa = { value:"setup/sofa", date:"2026-11-18", amount:-500, itemName:"Sofa", accountId:"savings" };
  const charge = debit("sofa", "Example Sofa deposit", 300);
  assert.equal(matchPlannedEventPayments([charge], [sofa], "savings").get("sofa"), sofa);
  assert.equal(matchPlannedEventPayments([charge], [sofa], "another").size, 0);
  assert.equal(matchPlannedEventPayments([debit("similar", "Furniture shop", 300)], [sofa], "savings").size, 0);
  assert.equal(matchPlannedEventPayments([debit("exact", "Furniture shop", 500)], [sofa], "savings").size, 1);
  assert.equal(matchPlannedEventPayments([debit("over", "Example Sofa", 700)], [sofa], "savings").size, 0);
  assert.equal(matchPlannedEventPayments([charge, debit("duplicate", "Sofa shop", 500)], [sofa], "savings").size, 0);
  assert.equal(matchPlannedEventPayments([charge], [sofa, {...sofa, value:"other/sofa"}], "savings").size, 0);
  assert.equal(matchPlannedEventPayments([{...charge, transferHint:true}], [sofa], "savings").size, 0);
  assert.equal(matchPlannedEventPayments([{...charge, rows:[...charge.rows, ...charge.rows]}], [sofa], "savings").size, 0);
});

// ---------------- Semicolon CSVs and near-duplicates (roadmap item 269) ----------------

test("a semicolon-separated export reads with its own delimiter, decimal commas intact", function(){
  var text = "Date;Description;Amount\n10/11/2026;FERN GROCER;12,50\n11/11/2026;FERN CAFE;4,50\n";
  var rows = parseCsv(text, detectCsvDelimiter(text));
  assert.equal(detectCsvDelimiter(text), ";");
  var parsed = parseBankCsv(rows);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].amount, 12.5);
  assert.equal(parsed.rows[0].description, "FERN GROCER");
  assert.equal(parsed.rows[1].amount, 4.5);
});

test("a near-duplicate on the same day is a possible duplicate, not a new row — but five days on is new", function(){
  var existing = [{ id: "t1", date: "2026-11-10", amount: 45.2, what: "Fern Grocer", bankWhat: "FERN GROCER 1234", account: "Bank One" }];
  function row(date, desc, amount){
    return parseBankCsv([["Date", "Description", "Amount"], [date, desc, amount]], { existing: existing }).rows[0];
  }
  // The same purchase with only a trivial difference in the words, the amount, or
  // the day is left out by default — the near passes catch all three.
  assert.equal(row("10/11/2026", "FERN GROCER", "-45.20").possibleDuplicate, true);
  assert.equal(row("10/11/2026", "FERN GROCER 1234", "-45.21").possibleDuplicate, true);
  assert.equal(row("11/11/2026", "FERN GROCER 1234", "-45.20").possibleDuplicate, true);
  // Five days on is a different purchase — a weekly shop repeats exactly like
  // this, so it stays new rather than being swallowed as a duplicate.
  var fifth = row("15/11/2026", "FERN GROCER 1234", "-45.20");
  assert.equal(fifth.duplicate, false);
  assert.equal(fifth.possibleDuplicate, false);
});

// Item 293: two different shops at the same price are two purchases, not one twice —
// once the gap is past a posting lag, the words have to agree. A day either side is
// still a lag, so the amount and date stand there; a row with no name at all has
// nothing to compare, so it still matches on amount and date alone.
test("two different same-price purchases three days apart are not flagged without a description match", function(){
  var existing = [{ id: "t1", date: "2026-11-10", amount: 45.2, what: "Fern Grocer", bankWhat: "FERN GROCER 1234", account: "Bank One" }];
  function row(date, desc, amount){
    return parseBankCsv([["Date", "Description", "Amount"], [date, desc, amount]], { existing: existing }).rows[0];
  }
  assert.equal(row("13/11/2026", "BANK ST BUTCHER", "-45.20").possibleDuplicate, false);
  assert.equal(row("13/11/2026", "FERN GROCER 1234", "-45.20").possibleDuplicate, true, "the same shop three days on still matches");
  assert.equal(row("11/11/2026", "BANK ST BUTCHER", "-45.20").possibleDuplicate, true, "a day on is a posting lag, not a second shop");
  // A hand-logged row names nothing, so the amount and date are all there is.
  var handLogged = [{ id: "t2", date: "2026-11-10", amount: 45.2, what: "" }];
  var hand = parseBankCsv([["Date", "Description", "Amount"], ["13/11/2026", "BANK ST BUTCHER", "-45.20"]], { existing: handLogged }).rows[0];
  assert.equal(hand.possibleDuplicate, true);
});
