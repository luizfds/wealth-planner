import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { todayVerdict } from "../src/calc/todayverdict.js";
import { rankQueue, QUEUE_RANK } from "../src/calc/todayqueue.js";

var TODAY = "2026-12-12";
function fine(over){
  return Object.assign({ today: TODAY, empty: false, hasIncome: true, overdue: null, urgentTitle: null,
    forecast: { account: "Everyday", buffer: null, below: null, negativeDate: null, payFound: true,
      lowest: { date: "2026-12-20", balance: 1200 }, lowestBeforePay: { date: "2026-12-14", balance: 900 } },
    nextPay: { date: "2026-12-15", what: "Pay" },
    nextBill: { what: "Rent", date: "2026-12-17", amount: 620 } }, over || {});
}

test("verdict: an empty household gets a getting-started line, not reassurance", function(){
  var v = todayVerdict(fine({ empty: true }));
  assert.equal(v.tone, "info");
  assert.match(v.headline, /get your money picture started/);
  assert.doesNotMatch(v.headline + v.detail, /\$/);
});

test("verdict: overdue bills lead, with the total and the oldest lateness", function(){
  var v = todayVerdict(fine({ overdue: { count: 2, total: 2430.90, oldestDays: 37 } }));
  assert.equal(v.tone, "bad");
  assert.equal(v.headline, "2 bills are overdue.");
  assert.match(v.detail, /\$2,431 to sort first — the oldest is 37 days late/);
  var one = todayVerdict(fine({ overdue: { count: 1, total: 95, oldestDays: 1 } }));
  assert.equal(one.headline, "1 bill is overdue.");
  assert.match(one.detail, /1 day late/);
});

test("verdict: fine until payday only when the forecast stays above zero until then", function(){
  var v = todayVerdict(fine());
  assert.equal(v.tone, "good");
  assert.equal(v.until, "2026-12-15");
  assert.match(v.headline, /fine until payday on 15 Dec/);
  assert.match(v.detail, /Lowest projected balance before then: \$900 on 14 Dec\. Next bill: Rent, \$620 on 17 Dec\./);
});

test("verdict: cash under zero before payday is said plainly", function(){
  var v = todayVerdict(fine({ forecast: { account: "Everyday", buffer: null, payFound: true,
    below: null, negativeDate: "2026-12-14", lowest: { date: "2026-12-14", balance: -120 },
    lowestBeforePay: { date: "2026-12-14", balance: -120 } } }));
  assert.equal(v.tone, "bad");
  assert.match(v.headline, /dips below \$0 before payday/);
  assert.match(v.detail, /−\$120 on 14 Dec; payday is 15 Dec/);
});

test("verdict: dipping under the person's buffer warns with the low point", function(){
  var v = todayVerdict(fine({ forecast: { account: "Everyday", buffer: 1000, payFound: true,
    below: { date: "2026-12-18", balance: 940 }, negativeDate: null,
    lowest: { date: "2026-12-20", balance: 700 }, lowestBeforePay: { date: "2026-12-14", balance: 1500 } } }));
  assert.equal(v.tone, "warn");
  assert.match(v.headline, /Everyday dips under its \$1,000 buffer on 18 Dec/);
  assert.match(v.detail, /Lowest projected balance: \$700 on 20 Dec/);
});

test("verdict: thin data says what would sharpen it, never a fake figure", function(){
  assert.match(todayVerdict(fine({ hasIncome: false })).headline, /Add your pay/);
  assert.match(todayVerdict(fine({ forecast: null })).headline, /Add an account balance/);
  // Payday scheduled but no pay seen landing: no claim of cover.
  var v = todayVerdict(fine({ forecast: { account: "Everyday", buffer: null, payFound: false,
    below: null, negativeDate: null, lowest: { date: "2027-01-21", balance: -399 },
    lowestBeforePay: null } }));
  assert.equal(v.tone, "info");
  assert.match(v.headline, /Payday is 15 Dec/);
  assert.doesNotMatch(v.headline, /fine/);
});

test("verdict: no payday scheduled — covered for 90 days, or running low with the caveat", function(){
  var ok = todayVerdict(fine({ nextPay: null }));
  assert.equal(ok.tone, "good");
  assert.match(ok.headline, /covered for the next 90 days/);
  assert.match(ok.detail, /No payday is scheduled/);
  var low = todayVerdict(fine({ nextPay: null, forecast: { account: "Everyday", buffer: null, payFound: false,
    below: null, negativeDate: "2027-02-01", lowest: { date: "2027-03-11", balance: -6669 },
    lowestBeforePay: null } }));
  assert.equal(low.tone, "warn");
  assert.match(low.headline, /Cash runs low on 1 Feb/);
});

test("queue ranking: overdue first, then due now, due soon, later, worth knowing; earliest date within a rank", function(){
  var entries = [
    { id: "know", rank: QUEUE_RANK.know, seq: 0 },
    { id: "suggest", rank: QUEUE_RANK.later, seq: 1 },
    { id: "bill-fri", rank: QUEUE_RANK.dueSoon, date: "2026-12-18", seq: 2 },
    { id: "bill-mon", rank: QUEUE_RANK.dueSoon, date: "2026-12-14", seq: 3 },
    { id: "autopay", rank: QUEUE_RANK.dueNow, date: "2026-12-12", seq: 4 },
    { id: "late-card", rank: QUEUE_RANK.overdue, date: "2026-11-05", seq: 5 },
    { id: "warn-todo", rank: QUEUE_RANK.dueSoon, seq: 6 }
  ];
  assert.deepEqual(rankQueue(entries).map(function(e){ return e.id; }),
    ["late-card", "autopay", "bill-mon", "bill-fri", "warn-todo", "suggest", "know"]);
  // The input order is left alone.
  assert.equal(entries[0].id, "know");
});
