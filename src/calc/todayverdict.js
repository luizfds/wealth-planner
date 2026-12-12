// ---------------- Today's verdict (V4 slice 1, docs/design/v4-vision.md Move 2) ----------------
//
// One honest line at the top of Today, derived only from figures the app already
// computes: overdue bills, the daily balance forecast (calc/dailyforecast.js), the
// next payday on the income schedule and the next bill. It never invents a figure:
// when the data can't support a verdict it says what would. Pure — home.js gathers
// the inputs; the rules are here so they can be tested without a DOM.
//
// inp: {
//   today, empty, hasIncome,
//   overdue: { count, total, oldestDays } | null,   // bills past due, unpaid
//   urgentTitle: string | null,                     // e.g. an overdue purchase bill
//   forecast: { account, buffer, below: {date,balance}|null,
//               lowest: {date,balance}, negativeDate, payFound,
//               lowestBeforePay: {date,balance}|null } | null,  // worst account
//   nextPay: { date, what } | null,
//   nextBill: { what, date, amount } | null
// }
// → { tone: "good"|"warn"|"bad"|"info", headline, detail, until: iso|null }
import { fmtCurrency0, fmtDate } from "../lib/format.js";

function money(n){ return (n < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(Math.round(Number(n) || 0))); }
function daysBetween(a, b){ return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }

export function todayVerdict(inp){
  inp = inp || {};
  var today = inp.today;
  // Overdue money outranks everything, even a thin household: a purchase bill can be
  // late before anything else is entered.
  var overdue = inp.overdue;
  if(overdue && overdue.count > 0) return { tone: "bad", until: null,
    headline: overdue.count === 1 ? "1 bill is overdue." : overdue.count + " bills are overdue.",
    detail: money(overdue.total) + " to sort first" +
      (overdue.oldestDays > 0 ? " — the oldest is " + overdue.oldestDays + " day" + (overdue.oldestDays === 1 ? "" : "s") + " late" : "") +
      ". They're at the top of Needs you." };
  if(inp.urgentTitle) return { tone: "bad", until: null,
    headline: inp.urgentTitle.replace(/\.$/, "") + ".",
    detail: "It's at the top of Needs you." };

  if(inp.empty) return { tone: "info", until: null,
    headline: "Let's get your money picture started.",
    detail: "Add your pay and your regular bills, and Today can tell you how far your cash stretches and what needs you." };

  if(!inp.hasIncome) return { tone: "info", until: null,
    headline: "Add your pay to see how far cash stretches.",
    detail: "With pay and bills in, Today can say whether you're fine until payday — and warn you when you're not." };

  var f = inp.forecast;
  if(!f) return { tone: "info", until: null,
    headline: "Add an account balance to see how far cash stretches.",
    detail: "Record a balance on Accounts and Today forecasts it day by day against your bills and payday." };

  var nextPay = inp.nextPay;
  // Cash under zero before payday (or with no payday scheduled, soon) can't wait.
  if(f.negativeDate && daysBetween(today, f.negativeDate) <= 30 &&
     (!nextPay || f.negativeDate < nextPay.date || f.payFound)){
    return { tone: "bad", until: null,
      headline: nextPay && f.negativeDate < nextPay.date
        ? "Cash dips below $0 before payday."
        : "Cash dips below $0 on " + fmtDate(f.negativeDate) + ".",
      detail: f.account + " is projected to reach " + money(f.lowest.balance) + " on " + fmtDate(f.lowest.date) +
        (nextPay ? "; payday is " + fmtDate(nextPay.date) + "." : ". No payday is scheduled in the forecast.") };
  }
  // Under the buffer the person set, within the month: a warning, with the low point.
  if(f.below && daysBetween(today, f.below.date) <= 30){
    return { tone: "warn", until: null,
      headline: f.account + " dips under its " + money(f.buffer) + " buffer on " + fmtDate(f.below.date) + ".",
      detail: "Lowest projected balance: " + money(f.lowest.balance) + " on " + fmtDate(f.lowest.date) +
        (nextPay ? "; payday is " + fmtDate(nextPay.date) + "." : ".") };
  }
  if(nextPay){
    var before = f.lowestBeforePay;
    if(before && before.balance >= 0){
      return { tone: "good", until: nextPay.date,
        headline: "You're fine until payday on " + fmtDate(nextPay.date) + ".",
        detail: "Lowest projected balance before then: " + money(before.balance) + " on " + fmtDate(before.date) +
          (inp.nextBill ? ". Next bill: " + inp.nextBill.what + ", " + money(inp.nextBill.amount) + " on " + fmtDate(inp.nextBill.date) + "." : ".") };
    }
    // Payday is scheduled but the forecast can't see pay landing (none logged yet):
    // say what's known — the bills before payday — without claiming cover.
    return { tone: "info", until: nextPay.date,
      headline: "Payday is " + fmtDate(nextPay.date) + ".",
      detail: "Log a pay landing in " + f.account + " and Today can say whether cash covers the bills before it." };
  }
  if(f.lowest.balance >= 0){
    return { tone: "good", until: null,
      headline: "Cash looks covered for the next 90 days.",
      detail: "Lowest projected balance: " + money(f.lowest.balance) + " on " + fmtDate(f.lowest.date) +
        ". No payday is scheduled — add pay dates on Income to sharpen this." };
  }
  return { tone: "warn", until: null,
    headline: "Cash runs low on " + fmtDate(f.negativeDate || f.lowest.date) + ".",
    detail: f.account + " is projected to reach " + money(f.lowest.balance) + " on " + fmtDate(f.lowest.date) +
      ". No payday is scheduled in the forecast." };
}
