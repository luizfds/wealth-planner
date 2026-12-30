import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../src/state.js";
import { postingHoliday, occurrencesBetween, billsForMonth, billsToConfirm, billPaymentOccurrence } from "../src/calc/bills.js";
import { forecastInputs } from "../src/calc/dailyforecast.js";
import { cardStatementSnapshot } from "../src/calc/cardstatement.js";
import { billsCalendarHtml } from "../src/components/cashflow.js";
import { rulesPageHtml, setRuleField, ruleTest } from "../src/components/rules.js";

test("a transfer matching reconciled statement activity clears an inferred repayment overestimate", () => {
  const accounts = [{ id:"card",name:"Card",type:"credit",statementStartDay:8,payDay:21 }];
  const month = "2026-12", today = "2026-12-28";
  const cycle = { start:"2026-11-09",end:"2026-12-07" };
  const statement = cardStatementSnapshot(cycle,[{ date:"2026-12-01",direction:"debit",amount:500,description:"Example store" }]);
  const reviews = { [month]:{ cardStatements:{ card:[statement] } } };
  const transactions = [{ date:"2026-11-08",account:"Card",amount:75,what:"Previous cycle" },
    { date:"2026-12-01",account:"Card",amount:500,what:"Example store" }];
  const transfer = { date:"2026-12-15",toId:"card",amount:500 };
  const payment = (logs,opts = reviews) => cardPaymentsForMonth(accounts,transactions,logs,month,today,null,opts)[0];
  assert.equal(payment([transfer],{}).amount,75);
  assert.equal(payment([transfer]).paid,true);
  assert.equal(payment([transfer]).matchedStatement,true);
  assert.equal(payment([{ ...transfer,amount:499 }]).paid,false);
  assert.equal(unloggedCardRepayments(accounts,transactions,[transfer],today,null,reviews).length,0);
});

test("part-payments leave the same remaining amount on Today, in Bills and in the account forecast", () => {
  const due = "2026-12-20", today = "2026-12-22";
  const accounts = [{ id:"acct", name:"Everyday", type:"everyday" }];
  const items = [{ id:"rates", what:"Example rates", amount:480, freq:"Monthly", account:"Everyday" }];
  const previous = { date:"2026-11-20", amount:480, linkedExpenseId:"rates", account:"Everyday" };
  const first = { id:"part-1", date:"2026-12-21", amount:20.25, linkedExpenseId:"rates", account:"Everyday",
    billOccurrence:{ lineId:"rates", due } };
  const transactions = [previous, first];
  const find = () => billsForMonth(items, transactions, "2026-12", today, { accounts }).days[due][0];
  assert.equal(find().remaining, 459.75);
  assert.equal(find().paid, false);
  assert.equal(upcomingBills(items, transactions, today, 7, { accounts })[0].amount, 459.75);
  assert.equal(billsToConfirm(items, transactions, today, { accounts })[0].amount, 459.75);
  const st = { accounts, transactions, shared:items };
  const events = () => forecastInputs(st, accounts[0], today, 7).events.filter(event => event.kind === "bill");
  assert.deepEqual(events().map(event => [event.date, event.dueDate, event.amount]), [[today,due,-459.75]]);
  const next = { ...first, id:"part-2", amount:80, billOccurrence:billPaymentOccurrence({ ...find(), due }) };
  transactions.push(next);
  items[0].amount = 500;
  assert.equal(find().remaining, 379.75, "budget edits apply to future bills");
  next.billOccurrence.settled = true;
  assert.equal(find().paidAmount, 100.25, "settling a bill leaves the actual payments intact");
  assert.equal(find().remaining, 0);
  assert.deepEqual(events(), []);
  delete next.billOccurrence.settled;
  next.amount = 459.75;
  assert.equal(find().paid, true, "the second payment can also cover the full remainder");
});

test("occurrences keep the anchor's day, clamped to short months", function(){
  assert.deepEqual(occurrencesBetween("2026-01-31", "Monthly", "2026-02-01", "2026-02-28"), ["2026-02-28"]);
  assert.deepEqual(occurrencesBetween("2026-01-31", "Monthly", "2026-03-01", "2026-03-31"), ["2026-03-31"]);
  assert.deepEqual(occurrencesBetween("2026-07-20", "Quarterly", "2026-10-01", "2026-10-31"), ["2026-10-20"]);
  assert.deepEqual(occurrencesBetween("2026-07-20", "Quarterly", "2026-09-01", "2026-09-30"), []);
  assert.deepEqual(occurrencesBetween("2026-09-28", "Fortnightly", "2026-10-01", "2026-10-31"), ["2026-10-12", "2026-10-26"]);
  assert.deepEqual(occurrencesBetween("2026-10-20", "Monthly", "2026-08-01", "2026-08-31"), ["2026-08-20"], "steps backwards too");
});

test("MO-28: two payments, one late, do not re-anchor the due date", function(){
  var items = [{ id: "phone", what: "Phone", amount: 50, freq: "Monthly" }];
  var tx = [
    { linkedExpenseId: "phone", date: "2026-11-10", amount: 50 },
    { linkedExpenseId: "phone", date: "2026-12-17", amount: 50 }
  ];
  // A tie (one payment on the 10th, one on the 17th) goes to the earliest day, not the newest.
  var jan = billsForMonth(items, tx, "2027-01", "2027-01-05");
  assert.deepEqual(Object.keys(jan.days), ["2027-01-10"]);
  var dec = billsForMonth(items, tx, "2026-12", "2026-12-20");
  assert.deepEqual(Object.keys(dec.days), ["2026-12-10"]);
});

test("MO-7: a card repayment short of the cycle's charges is part-paid, and the remainder is the amount", function(){
  var accounts = [{ name: "Everyday", type: "everyday" }, { name: "Card", type: "credit", statementStartDay: 12 }];
  var tx = monthly(14, [40, 40, 40, 40, 40, 40, 40], "Card").map(function(t){ t.linkedExpenseId = "ph"; return t; })
    .concat(weeklyShop().map(function(t){ t.linkedExpenseId = "gr"; t.account = "Card"; return t; }));
  var transfers = [{ to: "Card", date: "2026-09-27", amount: 540 }];
  var ps = cardPaymentsForMonth(accounts, tx, transfers, "2026-09", "2026-09-30", null, null);
  assert.equal(ps.length, 1);
  assert.equal(ps[0].charges, 580.15);
  assert.equal(ps[0].logged, 540);
  assert.equal(ps[0].amount, 40.15, "the still-owed remainder, not the transfer");
  assert.equal(ps[0].paid, false);
  assert.equal(ps[0].overdue, true);
  // A transfer that does cover the cycle stays paid in full.
  var full = cardPaymentsForMonth(accounts, tx, [{ to: "Card", date: "2026-09-27", amount: 600 }], "2026-09", "2026-09-30", null, null);
  assert.equal(full[0].paid, true);
  assert.equal(full[0].amount, 600);
});

test("MO-8: a card with charges but no repayment day is named, not folded as paid", function(){
  var accounts = [{ name: "Everyday", type: "everyday" }, { name: "Card", type: "credit", statementStartDay: 12 }];
  var tx = [{ linkedExpenseId: "g", date: "2026-09-05", amount: 120, account: "Card" }];
  var r = billsForMonth([{ id: "g", what: "Groceries", amount: 200, freq: "Weekly" }], tx, "2026-09", "2026-09-30", { accounts: accounts, transfers: [] });
  assert.deepEqual(r.cardsNoPayDay, [{ card: "Card", charges: 120 }]);
  assert.equal(r.cardPayments.length, 0, "nothing is scheduled to pay it off");
});

test("MO-26: the computed mortgage has no fold entry — its select would silently do nothing", function(){
  var items = [
    { id: "m", what: "Home mortgage", amount: 3000, freq: "Monthly", computed: true, mortgageBudget: true, startDate: "2026-01-15" },
    { id: "p", what: "Phone", amount: 50, freq: "Monthly" }
  ];
  var r = billsForMonth(items, [], "2026-09", "2026-09-30", {});
  assert.deepEqual(r.kinds.map(function(k){ return k.id; }), ["p"]);
  assert.deepEqual(Object.keys(r.days), ["2026-09-15"], "the mortgage still shows on the calendar");
});

test("a month's bills: paid when logged near the date, overdue when past and not, undated when never logged", function(){
  var items = [
    { id: "a", what: "Phone", amount: 50, freq: "Monthly" },
    { id: "b", what: "Gym", amount: 20, freq: "Weekly" },
    { id: "c", what: "Rates", amount: 400, freq: "Quarterly" },
    { id: "d", what: "Travel", amount: 3000, freq: "Yearly", irregular: true }
  ];
  var tx = [{ linkedExpenseId: "a", date: "2026-09-03" }, { linkedExpenseId: "a", date: "2026-10-04" }, { linkedExpenseId: "b", date: "2026-10-02" }];
  var r = billsForMonth(items, tx, "2026-10", "2026-10-18");
  // MO-28: two payments on different days tie, and the tie goes to the earliest day — the
  // October occurrence is the 3rd (paid by the 4th's payment, within the window), not the 4th.
  assert.equal(r.days["2026-10-03"][0].what, "Phone");
  assert.equal(r.days["2026-10-03"][0].paid, true);
  assert.equal(r.days["2026-10-09"][0].overdue, true);
  assert.equal(r.days["2026-10-23"][0].overdue, false);
  assert.deepEqual(r.undated.map(function(u){ return u.what; }), ["Rates"]);
  assert.equal(r.total, 50 + 20 * 5);
  var html = billsCalendarHtml(r, "2026-10", "2026-10-18", { view: "calendar" });
  assert.match(html, /Still to pay in October/);
  assert.match(html, /class="bc-key"/, "the calendar has a key");
  assert.match(html, /<b>\$[\d,]+<\/b> due in the next 14 days · \d+ payment/, "what's due in the next 14 days, the month being this one");
  assert.match(html, /bc-bill paid" title="Phone \$50 — paid"/);
  assert.match(html, /1 regular line with no payment logged yet/);
  // 1 October 2026 is a Thursday: three blank cells before it
  assert.equal((html.match(/bc-cell is-blank/g) || []).length, 3);
});

test("import rules: list, test a description, edit a field", function(){
  var keep = { importRules: state.importRules, accounts: state.accounts, categories: state.categories };
  try {
    state.importRules = [{ id: "r1", match: "fern cafe", linkedExpenseId: "e1", category: "", account: "", hits: 3 }, { id: "r2", match: "bank one interest", incomeTarget: "income:x", account: "", hits: 1 }];
    state.accounts = [{ name: "Card" }];
    state.categories = ["Food"];
    ruleTest.text = "FERN CAFE 0042 NEWTOWN";
    var html = rulesPageHtml([{ id: "e1", what: "Coffee" }]);
    assert.match(html, /Matched by <b>“fern cafe”<\/b> → Coffee/);
    assert.match(html, /class="rl-row is-hit"/);
    // November 2026: one line a rule — the words and where it files — opening to its fields; the matched one opens.
    assert.match(html, /<details class="rl-item is-hit" data-rl-item="0" open><summary class="rl-sum"><span class="rl-sum-text"><b>fern cafe<\/b><small>→ Coffee<\/small>/);
    assert.match(html, /<details class="rl-item" data-rl-item="1"><summary/);
    assert.match(html, /data-rl-del="0" aria-label="Delete rule fern cafe">Delete rule</);
    assert.match(html, /3×/);
    assert.match(html, /data-rl-key="incomeTarget"/);
    assert.ok(setRuleField(0, "match", "  Fern Café North! "));
    assert.equal(state.importRules[0].match, "fern caf north");
    assert.equal(setRuleField(0, "match", "!!"), false);
    setRuleField(0, "category", "Food");
    setRuleField(0, "linkedExpenseId", "e2");
    assert.equal(state.importRules[0].category, "", "a line replaces a category");
  } finally { Object.assign(state, keep); ruleTest.text = ""; }
});

// ---------------- v3.83.0: bills vs spending budgets; card bills on the card payment ----------------
import { lineKind, inferredLineKind, cycleFor, repaymentFor, cardRepaymentDay, cardPaymentsForMonth, unloggedCardRepayments } from "../src/calc/bills.js";

function weeklyShop(){
  // Three to five supermarket trips a week, all different amounts.
  var out = [], amts = [12.4, 87.9, 33.15, 140.2, 6.8];
  for(var d = 1; d <= 120; d++){
    if(d % 2 === 0 || d % 7 === 3){
      var dt = new Date(2026, 4, d);
      out.push({ date: dt.getFullYear() + "-" + String(dt.getMonth() + 1).padStart(2, "0") + "-" + String(dt.getDate()).padStart(2, "0"), amount: amts[d % 5] });
    }
  }
  return out;
}
function monthly(day, amounts, account){
  return amounts.map(function(a, i){ return { date: "2026-" + String(3 + i).padStart(2, "0") + "-" + String(day).padStart(2, "0"), amount: a, account: account }; });
}

test("many varying purchases make a spending budget; a steady one a period stays a bill", function(){
  assert.equal(inferredLineKind({ freq: "Weekly" }, weeklyShop()), "spending");
  assert.equal(inferredLineKind({ freq: "Monthly" }, monthly(14, [19, 19, 19, 19, 19])), "bill");
  // Power varies a lot with the season but lands on the same day each month: still a bill.
  assert.equal(inferredLineKind({ freq: "Monthly" }, monthly(3, [90, 210, 160, 70, 240, 120])), "bill");
  // A pet budget: weekly line, scattered trips of very different size.
  var pet = [["2026-05-02", 18], ["2026-05-13", 64], ["2026-05-16", 9.5], ["2026-06-04", 120], ["2026-06-25", 22], ["2026-07-01", 7]].map(function(x){ return { date: x[0], amount: x[1] }; });
  assert.equal(inferredLineKind({ freq: "Weekly" }, pet), "spending");
  // Two memberships billed the same day each week: many payments, but identical amounts.
  var gym = [];
  for(var w = 0; w < 10; w++){ var d = new Date(2026, 6, 1 + w * 7); var s = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); gym.push({ date: s, amount: 16 }, { date: s, amount: 16 }); }
  assert.equal(inferredLineKind({ freq: "Weekly" }, gym), "bill");
  assert.equal(inferredLineKind({ freq: "Weekly" }, weeklyShop().slice(0, 2)), "bill", "too little logged to judge");
  assert.equal(lineKind({ freq: "Weekly", billKind: "bill" }, weeklyShop()), "bill", "the person's choice wins");
  assert.equal(lineKind({ freq: "Monthly", billKind: "spending" }, monthly(14, [19, 19, 19])), "spending");
});

test("a charge's statement cycle and the repayment that pays it", function(){
  assert.deepEqual(cycleFor("2026-10-05", 12), { start: "2026-09-12", end: "2026-10-11" });
  assert.deepEqual(cycleFor("2026-10-12", 12), { start: "2026-10-12", end: "2026-11-11" });
  assert.deepEqual(cycleFor("2026-03-01", 1), { start: "2026-03-01", end: "2026-03-31" });
  assert.equal(repaymentFor("2026-10-05", 12, 27), "2026-10-27");
  assert.equal(repaymentFor("2026-10-14", 12, 27), "2026-11-27");
  assert.equal(repaymentFor("2026-10-14", 12, 3), "2026-12-03", "closes 11 Nov, next 3rd after that");
  var tr = [{ to: "Card", date: "2026-07-26", amount: 900 }, { to: "Card", date: "2026-08-28", amount: 800 }, { to: "Card", date: "2026-09-27", amount: 700 }, { to: "Savings", date: "2026-09-02", amount: 50 }];
  assert.equal(cardRepaymentDay({ name: "Card" }, tr), 27);
  assert.equal(cardRepaymentDay({ name: "Other" }, tr), null);
});

test("the month's card payment: what the closed cycle charged, or the repayment once logged", function(){
  var accounts = [{ name: "Everyday", type: "everyday" }, { name: "Card", type: "credit", statementStartDay: 12 }];
  var transfers = [{ to: "Card", date: "2026-08-27", amount: 610 }, { to: "Card", date: "2026-09-27", amount: 540 }];
  var tx = [
    { date: "2026-09-15", amount: 100, account: "Card" }, { date: "2026-10-06", amount: 45.5, account: "Card" },
    { date: "2026-10-13", amount: 999, account: "Card" }, { date: "2026-09-12", amount: 70, account: "Everyday" }
  ];
  var oct = cardPaymentsForMonth(accounts, tx, transfers, "2026-10", "2026-10-15");
  assert.equal(oct.length, 1);
  assert.equal(oct[0].date, "2026-10-27");
  assert.deepEqual(oct[0].cycle, { start: "2026-09-12", end: "2026-10-11" });
  assert.equal(oct[0].amount, 145.5);
  assert.equal(oct[0].paid, false);
  var sep = cardPaymentsForMonth(accounts, tx, transfers, "2026-09", "2026-10-15");
  assert.equal(sep[0].paid, true);
  assert.equal(sep[0].amount, 540);
});

test("the calendar: spending budgets off the days, card bills grouped under the card payment", function(){
  var items = [
    { id: "ph", what: "Phone", amount: 40, freq: "Monthly" },
    { id: "pw", what: "Power", amount: 150, freq: "Monthly" },
    { id: "gr", what: "Groceries", amount: 200, freq: "Weekly" }
  ];
  var tx = monthly(14, [40, 40, 40, 40, 40, 40, 40], "Card").map(function(t){ t.linkedExpenseId = "ph"; return t; })
    .concat(monthly(3, [120, 180, 90, 150, 140, 160, 130], "Everyday").map(function(t){ t.linkedExpenseId = "pw"; return t; }))
    .concat(weeklyShop().map(function(t){ t.linkedExpenseId = "gr"; t.account = "Card"; return t; }));
  var accounts = [{ name: "Everyday", type: "everyday" }, { name: "Card", type: "credit", statementStartDay: 12 }];
  var transfers = [{ to: "Card", date: "2026-08-27", amount: 610 }, { to: "Card", date: "2026-09-27", amount: 540 }];
  var r = billsForMonth(items, tx, "2026-09", "2026-09-30", { accounts: accounts, transfers: transfers });
  assert.deepEqual(r.spending.map(function(s){ return s.what; }), ["Groceries"]);
  assert.equal(r.spending[0].budget, Math.round(200 * 52 / 12 * 100) / 100);
  assert.ok(!Object.keys(r.days).some(function(k){ return r.days[k].some(function(b){ return b.what === "Groceries"; }); }));
  assert.equal(r.days["2026-09-14"][0].card, "Card");
  assert.equal(r.days["2026-09-14"][0].payOn, "2026-10-27", "charged in the cycle that closes 11 Oct");
  assert.equal(r.days["2026-09-03"][0].card, "");
  assert.equal(r.directTotal, 150);
  assert.equal(r.cardTotal, 40);
  // MO-7: the 27 September transfer ($540) never covered the cycle's $580.15 of charges — it
  // is part-paid, and the $40.15 still owed is the amount, not the transfer.
  assert.equal(r.cardPayments[0].charges, 580.15);
  assert.equal(r.cardPayments[0].logged, 540);
  assert.equal(r.cardPayments[0].amount, 40.15);
  assert.equal(r.cardPayments[0].paid, false);
  var html = billsCalendarHtml(r, "2026-09", "2026-09-30", { view: "calendar" });
  assert.match(html, /bc-bill card-pay overdue" title="Card payment \$40 — part-paid, \$540 logged/);
  assert.match(html, /bc-bill on-card paid" title="Phone \$40 on the Card, paid with the 27 Oct repayment/);
  // November 2026: the list — the card's bills one folded row; spending budgets are Budget's, not here.
  var list = billsCalendarHtml(r, "2026-09", "2026-09-30", { view: "list" });
  assert.match(list, /From your accounts/);
  assert.match(list, /<details class="bc-card-fold"><summary>.*On the Card · 1 bill/);
  assert.doesNotMatch(list + html, /Spending budgets/);
  // MO-7: September still owes the $40.15 remainder of the short repayment.
  assert.match(list, /Still to pay in September<\/span><b class="bc-hero-v">\$40\.15<\/b>/);
  assert.match(list, /\$690 paid so far/);
  assert.match(html, /data-bc-kind="gr"[^>]*>.*?<option value="" selected>Auto \(spending\)/);
});

test("a quarterly bill paid whenever the invoice arrives is still a bill", function(){
  var water = [["2025-11-27", 96], ["2026-03-11", 231], ["2026-04-29", 205], ["2026-06-03", 131], ["2026-08-25", 104]].map(function(x){ return { date: x[0], amount: x[1] }; });
  assert.equal(inferredLineKind({ freq: "Quarterly" }, water), "bill");
});

// ---------------- v3.84.0: ended and stopped bills; everything on the card in one payment ----------------
test("an ended line leaves the calendar; one that stopped being paid is asked about once", function(){
  var gymPays = [];
  for(var w = 0; w < 8; w++){ var d = new Date(2026, 1, 3 + w * 7); gymPays.push({ linkedExpenseId: "g", date: d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"), amount: 21 }); }
  // last payment 24 Mar 2026
  var items = [{ id: "g", what: "Gym", amount: 21, freq: "Weekly" }];
  var r = billsForMonth(items, gymPays, "2026-10", "2026-10-18");
  assert.deepEqual(Object.keys(r.days), [], "no weekly overdue gym in October");
  assert.deepEqual(r.stopped, [{ id: "g", what: "Gym", last: "2026-03-24" }]);
  // November 2026: asked in the Budget inbox (calc/tidyinbox.js), not on Bills.
  assert.doesNotMatch(billsCalendarHtml(r, "2026-10", "2026-10-18"), /Stopped\?|data-bc-end/);
  // March, when it was still being paid, is unchanged.
  assert.ok(billsForMonth(items, gymPays, "2026-03", "2026-10-18").days["2026-03-24"][0].paid);
  // Given an end date, it's simply gone — not asked about.
  items[0].endDate = "2026-03-24";
  var ended = billsForMonth(items, gymPays, "2026-10", "2026-10-18");
  assert.deepEqual(ended.stopped, []);
  assert.deepEqual(ended.kinds, []);
  // An end date mid-month keeps the dates up to it.
  items[0].endDate = "2026-03-12";
  assert.deepEqual(Object.keys(billsForMonth(items, gymPays, "2026-03", "2026-10-18").days), ["2026-03-03", "2026-03-10"]);
});

test("the card payment says what it pays for: bills, spending budgets and the rest", function(){
  var accounts = [{ name: "Card", type: "credit", statementStartDay: 12 }];
  var transfers = [{ to: "Card", date: "2026-08-27", amount: 610 }];
  var tx = [
    { date: "2026-09-15", amount: 30, account: "Card", linkedExpenseId: "b" },
    { date: "2026-09-20", amount: 75, account: "Card", linkedExpenseId: "s" },
    { date: "2026-09-22", amount: 12.5, account: "Card" }
  ];
  var p = cardPaymentsForMonth(accounts, tx, transfers, "2026-10", "2026-10-15", function(id){ return id === "b" ? "bill" : id === "s" ? "spending" : null; })[0];
  assert.equal(p.amount, 117.5);
  assert.deepEqual(p.split, { bills: 30, spending: 75, other: 12.5 });
});

// ---------------- v3.89.0: card payment reminders ----------------
import { cardPaymentReminders } from "../src/lib/notifications.js";
test("a card payment is announced a few days ahead, and nudged if it goes unlogged", function(){
  var accounts = [{ name: "Card", type: "credit", statementStartDay: 12 }];
  var transfers = [{ to: "Card", date: "2026-08-27", amount: 610 }];
  var tx = [{ date: "2026-09-20", amount: 300, account: "Card" }, { date: "2026-10-02", amount: 45, account: "Card" }];
  var soon = cardPaymentReminders(accounts, tx, transfers, "2026-10-24");
  assert.equal(soon.length, 1);
  assert.match(soon[0].title, /Card payment due in 3 days — about \$345/);
  assert.equal(soon[0].sub, "bills");
  assert.equal(cardPaymentReminders(accounts, tx, transfers, "2026-10-15").length, 0, "too early");
  var late = cardPaymentReminders(accounts, tx, transfers, "2026-10-30");
  assert.match(late[0].title, /not logged/);
  transfers.push({ to: "Card", date: "2026-10-27", amount: 345 });
  assert.equal(cardPaymentReminders(accounts, tx, transfers, "2026-10-30").length, 0, "paid");
});

// ---------------- v3.94.1: Home and the bell read the calendar ----------------
import { upcomingBills, billLineStatus } from "../src/calc/bills.js";
test("upcoming bills leave out ended lines, spending budgets, bills on a card and bills that stopped", function(){
  var items = [
    { id: "net", what: "Internet", amount: 70, freq: "Monthly" },
    { id: "gym", what: "Gym", amount: 21, freq: "Weekly", endDate: "2026-03-24" },
    { id: "old", what: "Old club", amount: 30, freq: "Monthly" },
    { id: "ph", what: "Phone", amount: 40, freq: "Monthly" },
    { id: "gr", what: "Groceries", amount: 200, freq: "Weekly" }
  ];
  var tx = monthly(29, [70, 70, 70, 70, 70, 70, 70], "Everyday").map(function(t){ t.linkedExpenseId = "net"; return t; })
    .concat(monthly(14, [40, 40, 40, 40, 40, 40, 40], "Card").map(function(t){ t.linkedExpenseId = "ph"; return t; }))
    .concat(weeklyShop().map(function(t){ t.linkedExpenseId = "gr"; t.account = "Card"; return t; }))
    .concat([{ linkedExpenseId: "gym", date: "2026-03-17", amount: 21 }, { linkedExpenseId: "gym", date: "2026-03-24", amount: 21 }])
    .concat([{ linkedExpenseId: "old", date: "2026-04-05", amount: 30 }, { linkedExpenseId: "old", date: "2026-05-05", amount: 30 }]);
  var accounts = [{ name: "Everyday", type: "everyday" }, { name: "Card", type: "credit", statementStartDay: 12 }];
  var transfers = [{ to: "Card", date: "2026-08-27", amount: 610 }, { to: "Card", date: "2026-09-27", amount: 540 }];
  var up = upcomingBills(items, tx, "2026-10-20", 14, { accounts: accounts, transfers: transfers });
  // MO-7: the August ($610 of $1,142.60) and September ($540 of $580.15) repayments were both
  // short, so their remainders are still owed and stay in the list — they used to read paid.
  assert.deepEqual(up.map(function(b){ return b.what + "@" + b.due; }), ["Card payment@2026-08-27", "Card payment@2026-09-27", "Card payment@2026-10-27", "Internet@2026-10-29"]);
  assert.equal(billLineStatus(items[1], tx, "2026-10-20"), "ended");
  assert.equal(billLineStatus(items[2], tx, "2026-10-20"), "stopped");
  assert.equal(billLineStatus(items[4], tx, "2026-10-20"), "spending");
  assert.equal(billLineStatus(items[0], tx, "2026-10-20"), "bill");
});

test("bills to confirm: fallen due, not logged — oldest first, once per missed month, card bills too", function(){
  var items = [
    { id: "p", what: "Power", amount: 150, freq: "Monthly", account: "Everyday" },
    { id: "n", what: "Phone", amount: 50, freq: "Monthly", account: "Everyday" },
    { id: "s", what: "Streaming", amount: 20, freq: "Monthly", account: "Card" },
    { id: "a", what: "Agent bill", amount: 60, freq: "Monthly", account: "Manager" }
  ];
  var tx = [
    { linkedExpenseId: "p", date: "2026-08-09", amount: 150, account: "Everyday" },
    { linkedExpenseId: "n", date: "2026-09-14", amount: 50, account: "Everyday" }, { linkedExpenseId: "n", date: "2026-10-14", amount: 50, account: "Everyday" },
    { linkedExpenseId: "s", date: "2026-09-06", amount: 20, account: "Card" },
    { linkedExpenseId: "a", date: "2026-09-05", amount: 60, account: "Manager" }
  ];
  var opts = { accounts: [{ name: "Everyday", type: "everyday" }, { name: "Card", type: "credit", statementStartDay: 12 }, { name: "Manager", type: "agent" }],
    transfers: [{ to: "Card", date: "2026-09-27", amount: 540 }] };
  var r = billsToConfirm(items, tx, "2026-10-20", opts);
  assert.deepEqual(r.map(function(b){ return b.what + " " + b.due; }), ["Power 2026-09-09", "Streaming 2026-10-06", "Power 2026-10-09"], "phone is paid; the agent's bill comes with their statement");
  assert.equal(r[0].amount, 150);
  assert.equal(r[1].card, "Card", "the card bill says which card it's on");
  assert.equal(r[1].payOn, "2026-10-27", "and which repayment it goes out with");
  var early = tx.filter(function(t){ return t.date <= "2026-08-20"; });
  assert.deepEqual(billsToConfirm(items, early, "2026-08-20", { accounts: [] }).map(function(b){ return b.what; }), [], "paid this month, and nothing before the first payment counts as missed");
});

test("a card bill logged on the card shows in the month's repayment", function(){
  var accounts = [{ name: "Everyday", type: "everyday" }, { name: "Card", type: "credit", statementStartDay: 12, payDay: 27 }];
  var items = [{ id: "s", what: "Streaming", amount: 20, freq: "Monthly", account: "Card" }];
  var tx = [{ linkedExpenseId: "s", date: "2026-09-06", amount: 20, account: "Card" },
    { linkedExpenseId: "s", date: "2026-10-06", amount: 20, account: "Card" }];
  var r = billsForMonth(items, tx, "2026-10", "2026-10-20", { accounts: accounts, transfers: [] });
  assert.equal(r.cardPayments.length, 1);
  assert.equal(r.cardPayments[0].date, "2026-10-27");
  assert.equal(r.cardPayments[0].charges, 20, "the October charge on the card");
  assert.equal(r.cardPayments[0].split.bills, 20, "counted as a bill, not other spending");
  assert.equal(r.cardPayments[0].amount, 20);
});

test("a card paid in full by direct debit is paid on its day, until the real repayment is logged", () => {
  // Invented: a card charged in its cycle, its repayment day set on the card, nothing logged.
  const accounts = [{ name: "Card A", type: "credit", statementStartDay: 1, payDay: 20, autoPayFrom: "Everyday" }, { name: "Everyday", type: "everyday" }];
  const tx = [{ date: "2026-09-05", amount: 120, account: "Card A" }, { date: "2026-09-12", amount: 80, account: "Card A" }];
  const before = cardPaymentsForMonth(accounts, tx, [], "2026-10", "2026-10-15");
  assert.equal(before[0].date, "2026-10-20");
  assert.equal(before[0].paid, false); assert.equal(before[0].overdue, false);
  const after = cardPaymentsForMonth(accounts, tx, [], "2026-10", "2026-10-25");
  assert.equal(after[0].paid, true); assert.equal(after[0].assumed, true); assert.equal(after[0].overdue, false);
  assert.equal(after[0].amount, 200);
  // The real repayment logged: paid, and no longer an assumption.
  const logged = cardPaymentsForMonth(accounts, tx, [{ date: "2026-10-21", amount: 200, from: "Everyday", to: "Card A" }], "2026-10", "2026-10-25");
  assert.equal(logged[0].paid, true); assert.equal(logged[0].assumed, false);
  // Without direct debit, the same day passing unlogged is overdue.
  const manual = cardPaymentsForMonth([{ name: "Card A", type: "credit", statementStartDay: 1, payDay: 20 }], tx, [], "2026-10", "2026-10-25");
  assert.equal(manual[0].overdue, true);
});

test("dismissing a bill date clears its reminders while the next occurrence is still due", () => {
  const lines = [{ id: "sample", what: "Subscription", amount: 20, freq: "Monthly", billKind: "bill" }];
  const tx = [{ id: "paid", linkedExpenseId: "sample", date: "2026-09-02", amount: 20 }];
  const opts = { dismissedBillOccurrences: { "sample:2026-10-02": true } };
  assert.deepEqual(billsToConfirm(lines, tx, "2026-11-04", opts).map(b => b.due), ["2026-11-02"]);
  assert.deepEqual(upcomingBills(lines, tx, "2026-10-04", 7, opts), []);
  const october = billsForMonth(lines, tx, "2026-10", "2026-10-04", opts);
  assert.equal(october.days["2026-10-02"][0].dismissed, true);
  assert.equal(october.days["2026-10-02"][0].paid, false);
  assert.equal(october.days["2026-10-02"][0].overdue, false);
  assert.equal(october.total, 20);
  assert.equal(october.paidTotal, 0);
});

// ---------------- Today fixes T-2, T-3, T-4, T-11, T-13 ----------------
test("weekly shopping in varying amounts is spending, not a bill (T-2)", function(){
  // The demo shape: a weekly line, about one shop a week, amounts that wander $60–$90.
  var pays = [];
  [65, 82, 70, 91, 62, 78, 88, 66, 74, 85, 69, 80].forEach(function(a, i){
    var d = new Date(2026, 8, 7 + i * 7);
    pays.push({ date: d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"), amount: a });
  });
  assert.equal(inferredLineKind({ freq: "Weekly" }, pays), "spending");
  var r = billsForMonth([{ id: "fuel", what: "Fuel", amount: 70, freq: "Weekly" }], pays.map(function(p){ return Object.assign({ linkedExpenseId: "fuel" }, p); }), "2026-12", "2026-12-11");
  assert.deepEqual(Object.keys(r.days), [], "no Fuel due-date on the calendar");
  assert.equal(r.spending[0].what, "Fuel");
});

test("an overdue bill stays visible past a week, until paid or dismissed (T-3)", function(){
  var items = [{ id: "ph", what: "Phone", amount: 50, freq: "Monthly" }];
  var tx = [{ linkedExpenseId: "ph", date: "2026-11-03", amount: 50 }];
  var up = upcomingBills(items, tx, "2026-12-11", 14, {});
  assert.deepEqual(up.map(function(b){ return b.what + "@" + b.due + (b.overdue ? " overdue" : ""); }), ["Phone@2026-12-03 overdue"]);
  var paid = upcomingBills(items, tx.concat([{ linkedExpenseId: "ph", date: "2026-12-03", amount: 50 }]), "2026-12-11", 14, {});
  assert.deepEqual(paid, [], "paid, so gone");
  var dismissed = upcomingBills(items, tx, "2026-12-11", 14, { dismissedBillOccurrences: { "ph:2026-12-03": true } });
  assert.deepEqual(dismissed, [], "dismissed, so gone");
});

test("a computed mortgage repayment surfaces as a dated, never-overdue bill (T-4)", function(){
  var items = [{ id: "mortgage:loan1", what: "Home mortgage", amount: 2997.75, freq: "Monthly", computed: true, mortgageBudget: true, startDate: "2026-12-15" }];
  var r = billsForMonth(items, [], "2026-12", "2026-12-20", {});
  assert.equal(r.days["2026-12-15"][0].what, "Home mortgage");
  assert.equal(r.days["2026-12-15"][0].amount, 2997.75);
  assert.equal(r.days["2026-12-15"][0].overdue, false, "a bank debit, not a bill to chase");
  assert.equal(r.days["2026-12-15"][0].computed, true);
  assert.deepEqual(upcomingBills(items, [], "2026-12-11", 14, {}).map(function(b){ return b.what + "@" + b.due; }), ["Home mortgage@2026-12-15"]);
  assert.deepEqual(billsToConfirm(items, [], "2026-12-20", {}), [], "never offered to confirm");
});

test("paying a bill a week late does not move next month's due date (T-11)", function(){
  var items = [{ id: "ph", what: "Phone", amount: 50, freq: "Monthly" }];
  var tx = ["2026-09-10", "2026-10-10", "2026-11-10", "2026-12-17"].map(function(d){ return { linkedExpenseId: "ph", date: d, amount: 50 }; });
  var dec = billsForMonth(items, tx, "2026-12", "2026-12-20", {});
  assert.deepEqual(Object.keys(dec.days), ["2026-12-10"], "due on the 10th, not the 17th");
  assert.equal(dec.days["2026-12-10"][0].paid, true, "the 17 Dec payment pays the 10 Dec bill");
  var jan = billsForMonth(items, tx, "2027-01", "2026-12-20", {});
  assert.deepEqual(Object.keys(jan.days), ["2027-01-10"], "next due 10 Jan, not 17 Jan");
});

test("a $0 bill has no occurrence to chase (T-13)", function(){
  var items = [{ id: "free", what: "Freebie", amount: 0, freq: "Monthly" }];
  var tx = [{ linkedExpenseId: "free", date: "2026-11-10", amount: 0 }];
  var r = billsForMonth(items, tx, "2026-12", "2026-12-11", {});
  assert.deepEqual(Object.keys(r.days), []);
  assert.deepEqual(upcomingBills(items, tx, "2026-12-11", 14, {}), []);
});

test("posting calendar covers moving Easter dates and regional Mondays",()=>{
  for(const day of ["2026-04-03","2026-04-06","2027-03-26","2027-03-29","2027-12-28"])assert.equal(postingHoliday(day),true);
  assert.equal(postingHoliday("2026-05-04","QLD"),true);
  assert.equal(postingHoliday("2026-05-04","NSW"),false);
  assert.equal(postingHoliday("2026-06-08","NSW"),true);
  assert.equal(postingHoliday("2026-06-08","WA"),false);
});
