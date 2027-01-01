import { cardStatementActivity, cardStatementsInMonth, cardStatementTotal, confirmedCardRepayments, validCardStatement } from "./cardstatement.js";
import { periodsOf, isActiveOn } from "./ledger.js";
import { daysBetween, freqStepMonths, isoDayNumber, occurrencesBetween, parseCalendarDate } from "../lib/calendar.js";
import { localDateStr } from "../lib/format.js";
import { autoPayLineIds } from "./autopay.js";
import { accountFor } from "./accountlinks.js";

export { occurrencesBetween };

export function billOccurrenceKey(b){ return b.id + ":" + b.due; }

function assignedBillDate(transaction, lineId){
  const occurrence = transaction.billOccurrence;
  const amount = Number(transaction.amount);
  if(!occurrence || occurrence.lineId !== lineId || !Number.isFinite(amount) || amount <= 0 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(occurrence.due)) return null;
  const date = parseCalendarDate(occurrence.due);
  return Number.isFinite(date.getTime()) && localDateStr(date) === occurrence.due ? occurrence.due : null;
}

// A budget edit should update the next bill without changing the amount on a bill already being paid.
export function billPaymentOccurrence(bill){
  return { lineId:bill.id, due:bill.due, expected:bill.expected ?? bill.amount };
}

export function setBillOccurrenceDismissed(household, key, dismissed){
  const previous = household.dismissedBillOccurrences;
  const next = { ...previous };
  if(dismissed) next[key] = true; else delete next[key];
  household.dismissedBillOccurrences = next;
  return () => { household.dismissedBillOccurrences = previous; };
}

// ---------------- The bills calendar (v3.60.0) ----------------
//
// When each regular bill lands in a month, worked out from the last time it was paid: a monthly
// line paid on 3 September is due 3 October, a quarterly one paid 20 July is due 20 October. Each
// occurrence says whether it's been paid (a transaction on that line within a few days of it) so
// the month reads as a checklist. Lines never logged have no day to put them on — they're listed
// separately rather than guessed. Pure: everything comes in as arguments.
var PAID_WINDOW_DAYS = 6;
// Whether any of the sorted day numbers is within `w` days of `day`: a binary search, not a scan of years of history.
function anyWithin(sortedDays, day, w){
  var lo = 0, hi = sortedDays.length;
  while(lo < hi){ var mid = (lo + hi) >> 1; if(sortedDays[mid] < day - w) lo = mid + 1; else hi = mid; }
  return lo < sortedDays.length && sortedDays[lo] <= day + w;
}

// ---------------- A bill, or a spending budget? (v3.83.0) ----------------
//
// Every regular line used to be a bill, so a weekly groceries budget sat on the calendar four times
// a month as if it were a direct debit. What's logged tells them apart: a bill is about one payment
// a period, on a steady rhythm or for a steady amount (the electricity varies but comes monthly; the
// gym comes twice a week but is always the same). A spending budget is many purchases of varying
// size — groceries, petrol, the pet, online shopping. line.billKind ("bill" | "spending") overrides.
var PERIOD_DAYS = { Weekly: 7, Fortnightly: 14, Monthly: 30.44, Quarterly: 91.31, "Half-yearly": 182.62, Yearly: 365.25 };
export function lineKindFeatures(payments, freq){
  var pays = (payments || []).filter(function(p){ return p.date && Number(p.amount) > 0; }).sort(function(a, b){ return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  if(!pays.length) return null;
  // The last twelve months of it: an old habit isn't today's line.
  var last = pays[pays.length - 1].date;
  var from = String(Number(last.slice(0, 4)) - 1) + last.slice(4);
  pays = pays.filter(function(p){ return p.date > from; });
  var per = PERIOD_DAYS[freq] || 30.44;
  var span = daysBetween(pays[pays.length - 1].date, pays[0].date);
  var gaps = [];
  for(var i = 1; i < pays.length; i++) gaps.push(daysBetween(pays[i].date, pays[i - 1].date));
  var regular = gaps.length ? gaps.filter(function(g){ return Math.abs(g - per) <= Math.max(3, per * 0.2); }).length / gaps.length : 1;
  var amts = pays.map(function(p){ return Number(p.amount); });
  var mean = amts.reduce(function(s, a){ return s + a; }, 0) / amts.length;
  var sd = Math.sqrt(amts.reduce(function(s, a){ return s + (a - mean) * (a - mean); }, 0) / amts.length);
  // Payments per calendar month, whatever the line's own frequency says: a weekly line can never
  // exceed 1 per period, so perPeriod alone can never tell groceries from a direct debit.
  return { count: pays.length, perPeriod: pays.length / (span / per + 1), perMonth: pays.length / (span / 30.44 + 1), regular: regular, spread: mean ? sd / mean : 0 };
}
export function lineKind(line, payments){
  // A later change in Bills takes precedence over a saved check-in.
  if(line?.pipCost && line.pipCost.billKindAtAnswer === (line.billKind || "")){
    if(line.pipCost.kind === "regular") return "bill";
    if(["visit", "pack", "paused"].includes(line.pipCost.kind)) return "spending";
  }
  if(line && (line.billKind === "bill" || line.billKind === "spending")) return line.billKind;
  return inferredLineKind(line, payments);
}
export function inferredLineKind(line, payments){
  // An explicitly matched instalment is evidence of a bill even when the amount varies.
  if(line?.id && payments?.some(payment => assignedBillDate(payment, line.id))) return "bill";
  var f = lineKindFeatures(payments, line && line.freq);
  if(!f || f.count < 3) return "bill";
  // Paid several times a month in varying amounts is day-to-day spending, not a bill —
  // measured against the month, not the line's own frequency, so a weekly groceries or fuel
  // budget stops sitting on the calendar as if it were a direct debit. A steady amount stays
  // a bill whatever its rhythm: the gym, twice a week at the same $16.
  if(f.perMonth >= 3 && f.spread >= 0.05) return "spending";
  if(f.perPeriod >= 2.5 && f.spread >= 0.2) return "spending";
  // A quarterly or yearly line is paid when the invoice comes, which wanders — an uneven rhythm
  // there is still one bill a period. Only several payments a period make it spending.
  if(freqStepMonths(line && line.freq) >= 3) return f.perPeriod >= 2 && f.spread >= 0.35 ? "spending" : "bill";
  if(f.spread >= 0.35 && (f.perPeriod > 1.3 || f.regular < 0.8)) return "spending";
  return "bill";
}

// ---------------- Card bills on the card repayment (v3.83.0) ----------------
//
// A bill charged to a credit card doesn't leave the bank on its own day: it goes out with the card
// repayment. The repayment day is read from the repayments already logged as transfers to the card
// (the most common day of the month); the amount, until it's been paid, is what was charged in the
// statement cycle that closed before it (cycle from account.statementStartDay).
function clampDay(ym, day){
  var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  var dim = new Date(y, m, 0).getDate();
  return ym + "-" + String(Math.min(day, dim)).padStart(2, "0");
}
function addMonths(ym, n){ var d = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); }
function addDays(isoStr, n){ var d = parseCalendarDate(isoStr); d.setDate(d.getDate() + n); return localDateStr(d); }
// v3.139.0: a card can carry its repayment day (`payDay`) — needed when it's paid by direct debit and
// nothing is logged to read the day from. Set, it wins over the logged repayments' day.
export function cardRepaymentDay(card, transfers){
  if(card && Number(card.payDay) >= 1) return Math.min(31, Math.round(Number(card.payDay)));
  var days = (transfers || []).filter(function(t){ return t.to === card.name && t.date && Number(t.amount) > 0; })
    .sort(function(a, b){ return a.date < b.date ? 1 : -1; }).slice(0, 6).map(function(t){ return Number(t.date.slice(8, 10)); });
  if(!days.length) return null;
  days.sort(function(a, b){ return a - b; });
  return days[Math.floor((days.length - 1) / 2)];
}
// The statement cycle a charge on `date` falls in, given the cycle's start day: { start, end }.
export function cycleFor(date, startDay){
  startDay = Math.min(28, Math.max(1, Number(startDay) || 1));
  var ym = date.slice(0, 7);
  var start = Number(date.slice(8, 10)) >= startDay ? clampDay(ym, startDay) : clampDay(addMonths(ym, -1), startDay);
  var end = addDays(clampDay(addMonths(start.slice(0, 7), 1), startDay), -1);
  return { start: start, end: end };
}
// The repayment that pays a charge made on `date`: the first repayment day after its cycle closes.
export function repaymentFor(date, startDay, payDay){
  var end = cycleFor(date, startDay).end;
  var ym = end.slice(0, 7), d = clampDay(ym, payDay);
  return d > end ? d : clampDay(addMonths(ym, 1), payDay);
}

function matchedStatementPayment(card, cycle, transactions, transfers, monthReviews, today){
  if(!card.id || !today) return null;
  const paid = transfers.filter(row => row.date > cycle.end && row.date <= today)
    .reduce((cents,row) => cents + Math.round(Number(row.amount) * 100),0);
  if(!(paid > 0)) return null;
  const ym = cycle.end.slice(0,7);
  const statement = cardStatementsInMonth({ monthReviews },ym,card.id).find(row => row.end === cycle.end &&
    row.override == null && Math.abs(daysBetween(row.start,cycle.start)) <= 3 && validCardStatement(row,ym) && row.entries?.length);
  if(!statement) return null;
  const amount = cardStatementTotal(statement);
  if(!(amount > 0) || Math.round(amount * 100) !== paid) return null;
  const activity = cardStatementActivity({transactions,monthReviews},card,statement,tx =>
    tx.accountId ? (tx.accountId === card.id ? card.name : "") : tx.account);
  return activity.missing || activity.extras.length ? null : { cycle:{start:statement.start,end:statement.end}, amount };
}
// The repayments due in a month for each credit card: { card, date, amount, paid, estimated,
// cycle: {start,end}, charges }.
// kindOf(lineId) → "bill" | "spending" | null splits the charges: everything on the card goes out
// in the one repayment, bills and groceries and one-offs alike.
export function cardPaymentsForMonth(accounts, transactions, transfers, ym, today, kindOf, monthReviews, confirmed = confirmedCardRepayments(accounts, transfers, monthReviews, today)){
  const out = confirmed.filter(row => row.date.slice(0, 7) === ym && !row.superseded);
  const appliedTransfers = new Set(confirmed.flatMap(row => row.appliedTransfers));
  (accounts || []).filter(function(a){ return a && a.type === "credit" && a.name; }).forEach(function(card){
    var payDay = cardRepaymentDay(card, transfers);
    if(!payDay) return;
    var date = clampDay(ym, payDay);
    var paidTx = (transfers || []).filter(function(t){ return !appliedTransfers.has(t) && (t.toId && card.id ? t.toId === card.id : t.to === card.name) && t.date && Math.abs(daysBetween(t.date, date)) <= PAID_WINDOW_DAYS; });
    // The cycle this repayment settles: the one that closed most recently before it.
    var cycle = cycleFor(addDays(date, -1), card.statementStartDay);
    if(cycle.end >= date) cycle = cycleFor(addDays(cycle.start, -1), card.statementStartDay);
    const replaced = confirmed.some(row => {
      if(row.card !== card.name) return false;
      if(row.date === date) return true;
      // A shifted due date can move to another month. Match the printed
      // statement close to the closest scheduled cycle, independent of due month.
      const current = cycleFor(row.cycle.end, card.statementStartDay);
      const prior = cycleFor(addDays(current.start, -1), card.statementStartDay);
      const closest = daysBetween(current.end, row.cycle.end) <= daysBetween(row.cycle.end, prior.end) ? current : prior;
      return closest.end === cycle.end;
    });
    if(replaced) return;
    var split = { bill: 0, spending: 0, other: 0 };
    var charges = (transactions || []).reduce(function(s, t){
      if(t.account !== card.name || !(t.date >= cycle.start && t.date <= cycle.end)) return s;
      var k = kindOf && t.linkedExpenseId ? kindOf(t.linkedExpenseId) : null;
      split[k === "bill" || k === "spending" ? k : "other"] += Number(t.amount) || 0;
      return s + (Number(t.amount) || 0);
    }, 0);
    var paid = paidTx.reduce(function(s, t){ return s + Number(t.amount); }, 0);
    // v3.139.0: a card paid in full by direct debit (`autoPayFrom`, an account name) is taken as paid
    // once its day has come, until the real repayment is logged — never "overdue" for want of logging.
    var autoPaid = !paidTx.length && !!card.autoPayFrom && !!today && date <= today;
    // MO-7: any transfer near the day used to count as paid in full, whatever its size — a $400
    // transfer against $2,579 of charges read "paid ✓" and the $2,179 remainder was chased
    // nowhere. Paid now means the transfer covers the cycle's charges (within cents); anything
    // less leaves the remainder still due, and `amount` is that remainder — the same shape the
    // confirmed-statement rows already use (cardstatement.js: remaining/logged/paid).
    var chargesR = Math.round(charges * 100) / 100, paidR = Math.round(paid * 100) / 100;
    const matched = paidR > 0 && paidR < chargesR ? matchedStatementPayment(card,cycle,transactions,paidTx,monthReviews,today) : null;
    if(matched) chargesR = matched.amount;
    var fullyPaid = !!matched || paidTx.length > 0 && paidR + 0.005 >= chargesR;
    var remaining = Math.max(0, Math.round((chargesR - paidR) * 100) / 100);
    out.push({ card: card.name, date: date, payDay: payDay, cycle: matched?.cycle || cycle, autoPayFrom: card.autoPayFrom || "", assumed: autoPaid,
      // MO-12: where the repayment usually comes from, so Bills can pre-fill "Log repayment".
      from: usualCardSource(card, accounts, transfers),
      charges: chargesR,
      split: matched ? null : { bills: Math.round(split.bill * 100) / 100, spending: Math.round(split.spending * 100) / 100, other: Math.round(split.other * 100) / 100 },
      matchedStatement:!!matched,
      amount: Math.round((paidTx.length ? (fullyPaid ? paidR : remaining) : chargesR) * 100) / 100,
      logged: paidR,
      paid: fullyPaid || autoPaid, overdue: !fullyPaid && !autoPaid && !!today && date < today,
      // Charges still being made: the cycle hasn't closed yet, so this is "so far".
      open: !!today && cycle.end >= today });
  });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// The schedule a bill is due on, read from when it was actually paid — not from the last
// payment alone. Paying 7 days late used to re-anchor the whole calendar (a 10th-of-the-month
// bill paid on the 17th came due on the 17th next month). The anchor is the day the payments
// usually land on: the modal day-of-month for monthly-or-longer lines, the modal weekday for
// weekly/fortnightly ones, over the last twelve months. A tie means there is no usual day yet
// — with two payments, one on time and one late, the late one must not win by being newer —
// so ties go to the earliest day (MO-28, the T-11 residual).
// Falls back to the first payment when there is nothing to take a mode from.
function scheduleAnchor(dates, freq){
  if(!dates || !dates.length) return null;
  var last = dates[dates.length - 1];
  var win = dates.filter(function(d){ return d > String(Number(last.slice(0, 4)) - 1) + last.slice(4); });
  var use = win.length ? win : dates;
  var counts = {}, first = {};
  use.forEach(function(d){
    var k = (freq === "Weekly" || freq === "Fortnightly") ? String(new Date(d + "T00:00:00").getDay()) : d.slice(8, 10);
    counts[k] = (counts[k] || 0) + 1;
    if(!first[k]) first[k] = d;
  });
  var best = Object.keys(counts).sort(function(a, b){ return counts[b] - counts[a] || (first[a] < first[b] ? -1 : 1); })[0];
  if(freq === "Weekly" || freq === "Fortnightly"){
    var wd = Number(best), base = new Date(last + "T00:00:00"), diff = (wd - base.getDay() + 7) % 7;
    if(diff > 3) diff -= 7;
    base.setDate(base.getDate() + diff);
    return localDateStr(base);
  }
  var y = Number(last.slice(0, 4)), m = Number(last.slice(5, 7)), dim = new Date(y, m, 0).getDate();
  return last.slice(0, 7) + "-" + String(Math.min(Number(best), dim)).padStart(2, "0");
}
// Whether a logged payment pays the occurrence on `due`: within the usual window, or up to a
// week late — but only when the payment isn't another occurrence's own payment (a weekly bill
// paid on its next due date pays that one, not this).
function occurrencePaid(dayNums, due, anchor, freq){
  var occDay = isoDayNumber(due);
  if(anyWithin(dayNums, occDay, PAID_WINDOW_DAYS)) return true;
  for(var i = 0; i < dayNums.length; i++){
    var p = dayNums[i];
    if(p <= occDay || p > occDay + 7) continue;
    var near = occurrencesBetween(anchor, freq, addDays(due, -14), addDays(due, 14));
    var other = near.some(function(o){ return o !== due && Math.abs(isoDayNumber(o) - p) <= PAID_WINDOW_DAYS; });
    if(!other) return true;
  }
  return false;
}

// { days: { "YYYY-MM-DD": [bill] }, undated: [line], spending: [line], cardPayments: [payment],
//   total, paidTotal, directTotal, cardTotal } for one month.
// bill: { id, what, amount, date, paid, overdue, estimated, card, payOn, agent }. agent: the property
// manager account that pays it out of the rent (never overdue, never upcoming). card: the credit card it's
// charged to (from its latest payment), payOn: that card's repayment the charge goes out with.
// opts.accounts and opts.transfers support card repayments. opts.autoPayments supplies the lines managed automatically.
export function billsForMonth(items, transactions, ym, today, opts){
  opts = opts || {};
  const confirmed = opts.confirmedCardPayments ?? confirmedCardRepayments(opts.accounts, opts.transfers, opts.monthReviews, today);
  var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  var start = ym + "-01", end = ym + "-" + String(new Date(y, m, 0).getDate()).padStart(2, "0");
  var byLine = {};
  (transactions || []).forEach(function(t){ if(t.linkedExpenseId && t.date) (byLine[t.linkedExpenseId] = byLine[t.linkedExpenseId] || []).push(t); });
  var cards = {};
  (opts.accounts || []).forEach(function(a){ if(a && a.type === "credit" && a.name) cards[a.name] = { card: a, payDay: cardRepaymentDay(a, opts.transfers) }; });
  // v3.101.0: bills a property manager pays out of the rent — never a debit from the household.
  var agents = {};
  (opts.accounts || []).forEach(function(a){ if(a && a.type === "agent" && a.name) agents[a.name] = true; });
  var days = {}, undated = [], spending = [], kinds = [], stopped = [], kindById = {}, total = 0, paidTotal = 0, cardTotal = 0, agentTotal = 0;
  var managed = autoPayLineIds(opts);
  (items || []).forEach(function(i){
    // A computed mortgage repayment (a PPOR loan with "Include repayment in Budget"): it is
    // money out every month, so it gets a dated occurrence on the first-repayment day — but it
    // is a bank debit, not a bill to chase: never overdue, never offered to confirm, and with no
    // Paid button (there is no transaction to log against a computed line). Its payer account
    // isn't recorded anywhere, so the forecast can't debit it to an account; a scheduled
    // transfer for it is read by the forecast instead (calc/dailyforecast.js).
    if(i.computed && i.mortgageBudget && i.id && !managed[i.id] && !(i.endDate && i.endDate < start) && !(i.startDate && i.startDate > end)){
      var mAmount = Number(i.amount) || 0;
      if(mAmount > 0 && i.startDate){
        // MO-26: no kinds entry — the fold's select writes billKind onto a loggable line, and a
        // computed mortgage isn't one, so its select silently did nothing. It is a bank debit,
        // always a bill; there is nothing to choose. kindById still records that.
        kindById[i.id] = "bill";
        occurrencesBetween(i.startDate, "Monthly", start, end).forEach(function(d){
          if(!isActiveOn(i, d)) return;
          var mb = { id: i.id, what: i.what || "Mortgage", amount: mAmount, remaining:mAmount, date: d, paid: false, dismissed: false, overdue: false, estimated: false, overridden: false,
            card: "", payOn: "", agent: "", account: "", computed: true };
          (days[d] = days[d] || []).push(mb);
          total += mb.amount;
        });
      }
      return;
    }
    if(!i.id || i.irregular || i.computed || managed[i.id]) return;
    // Ended before the month began, or not started by its end: not this month's business.
    if((i.endDate && i.endDate < start) || (i.startDate && i.startDate > end)) return;
    var logged = (byLine[i.id] || []).slice().sort(function(a, b){ return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var kind = lineKind(i, logged);
    kindById[i.id] = kind;
    kinds.push({ id: i.id, what: i.what || "Line", kind: kind, setting: i.billKind === "bill" || i.billKind === "spending" ? i.billKind : "", auto: inferredLineKind(i, logged) });
    if(kind === "spending"){
      var spent = logged.reduce(function(s, t){ return t.date >= start && t.date <= end ? s + (Number(t.amount) || 0) : s; }, 0);
      spending.push({ id: i.id, what: i.what || "Spending", budget: Math.round(periodsOf(i.amount, i.freq).monthly * 100) / 100, spent: Math.round(spent * 100) / 100, overridden: !!i.billKind });
      return;
    }
    // A payment explicitly assigned to an occurrence keeps its actual date in the ledger.
    // Use its due date for the schedule and don't let its actual date also pay another occurrence.
    const assigned = new Map(), dates = [], dayNums = [];
    logged.forEach(t => {
      const due = assignedBillDate(t, i.id);
      dates.push(due || t.date);
      if(!due){ dayNums.push(isoDayNumber(t.date)); return; }
      const payment = assigned.get(due) || { cents:0, expected:null, settled:false, id:null };
      const expected = t.billOccurrence.expected;
      if(payment.expected == null && Number.isFinite(expected) && expected > 0) payment.expected = expected;
      payment.cents += Math.round(Number(t.amount) * 100);
      payment.settled ||= t.billOccurrence.settled === true;
      payment.id = t.id || payment.id;
      assigned.set(due, payment);
    });
    if(assigned.size) dates.sort();
    const lastPayment = logged[logged.length - 1];
    // A payment with a known payer is evidence for the forecast. An empty or obsolete link on
    // a payment should leave the configured payer available for the next occurrence.
    var lastAcct = accountFor(lastPayment, "account", opts)?.name || accountFor(i, "account", opts)?.name ||
      lastPayment?.account || i.account || "";
    var onCard = cards[lastAcct] || null;
    var byAgent = !!agents[lastAcct];
    var anchor, estimated = false;
    // Occurrences step from the schedule's usual day (scheduleAnchor), not the last payment —
    // a late payment must not move next month's due date. `anchor` stays the last payment for
    // the stopped-bill check below, which is about how long since anything was paid.
    if(dates.length) anchor = scheduleAnchor(dates, i.freq) || dates[dates.length - 1];
    else if(i.dueMonth >= 1 && i.dueMonth <= 12 && freqStepMonths(i.freq) > 1){
      // v3.72.0: a renewal with a due month (and day) gets its date before it's ever paid.
      var dim = new Date(y, Number(i.dueMonth), 0).getDate();
      anchor = y + "-" + String(i.dueMonth).padStart(2, "0") + "-" + String(Math.min(Number(i.dueDay) || 1, dim)).padStart(2, "0");
      estimated = true;
    } else { undated.push({ id: i.id, what: i.what || "Bill", amount: Number(i.amount) || 0, freq: i.freq, overridden: !!i.billKind }); return; }
    // A bill that stopped being paid (a cancelled membership) without an end date: once today is
    // well past two and a half periods since the last payment, its later dates are noise, not
    // overdue bills. Listed once as "stopped?" with the last payment, to end it there.
    var quietAfter = null;
    if(dates.length && today && !i.endDate){
      var q = addDays(anchor, Math.round((PERIOD_DAYS[i.freq] || 30.44) * 2.5) + 7);
      if(today > q){ quietAfter = q; if(end >= q) stopped.push({ id: i.id, what: i.what || "Bill", last: anchor }); }
    }
    occurrencesBetween(anchor, i.freq, start, end).forEach(function(d){
      if(!isActiveOn(i, d) || (quietAfter && d > quietAfter)) return;
      const payment = assigned.get(d);
      const amount = payment?.expected ?? Number(i.amount);
      if(!(amount > 0)) return;
      const paidAmount = payment ? payment.cents / 100 : occurrencePaid(dayNums, d, anchor, i.freq) ? amount : 0;
      const remaining = payment?.settled ? 0 : Math.max(0, Math.round(amount * 100) - Math.round(paidAmount * 100)) / 100;
      var paid = remaining === 0;
      var dismissed = !!opts.dismissedBillOccurrences?.[billOccurrenceKey({ id: i.id, due: d })];
      const statement = onCard && confirmed.find(row => row.card === lastAcct && d >= row.cycle.start && d <= row.cycle.end);
      var bill = { id: i.id, what: i.what || "Bill", amount, remaining, paidAmount, paymentId:payment?.id, date: d, paid: paid, dismissed: dismissed, overdue: !byAgent && !paid && !dismissed && today && d < today, estimated: estimated, overridden: !!i.billKind,
        card: onCard ? lastAcct : "", payOn: statement ? statement.date : onCard && onCard.payDay ? repaymentFor(d, onCard.card.statementStartDay, onCard.payDay) : "",
        agent: byAgent ? lastAcct : "", account: lastAcct || "" };
      (days[d] = days[d] || []).push(bill);
      total += bill.amount;
      if(bill.card) cardTotal += bill.amount;
      if(bill.agent) agentTotal += bill.amount;
      paidTotal += Math.min(bill.amount, paidAmount);
    });
  });
  Object.keys(days).forEach(function(d){ days[d].sort(function(a, b){ return b.amount - a.amount; }); });
  spending.sort(function(a, b){ return b.budget - a.budget; });
  // Lines outside this month still classify card charges (an ended line's last charges, say).
  (items || []).forEach(function(i){
    if(i.id && !kindById[i.id] && !i.irregular && !i.computed) kindById[i.id] = lineKind(i, byLine[i.id] || []);
  });
  var cardPayments = opts.accounts ? cardPaymentsForMonth(opts.accounts, transactions, opts.transfers, ym, today, function(id){ return kindById[id] || null; }, opts.monthReviews, confirmed) : [];
  var r2 = function(n){ return Math.round(n * 100) / 100; };
  kinds.sort(function(a, b){ return a.what.localeCompare(b.what); });
  // MO-8: a card with charges but no repayment day gets no repayment row at all — its bills
  // fold away as "paid with the card" while nothing will ever pay them. Name those cards
  // (with the month's charges on them) so Bills can prompt for a repayment day instead of
  // silently showing $0 still to pay.
  var cardsNoPayDay = Object.keys(cards).filter(function(name){ return !cards[name].payDay; }).map(function(name){
    var charged = (transactions || []).reduce(function(s, t){ return t && t.account === name && t.date >= start && t.date <= end ? s + (Number(t.amount) || 0) : s; }, 0);
    return { card: name, charges: r2(charged) };
  }).filter(function(c){ return c.charges > 0; });
  return { start: start, end: end, days: days, undated: undated, spending: spending, cardPayments: cardPayments, kinds: kinds, stopped: stopped,
    cardsNoPayDay: cardsNoPayDay,
    total: r2(total), paidTotal: r2(paidTotal), cardTotal: r2(cardTotal), agentTotal: r2(agentTotal), directTotal: r2(total - cardTotal - agentTotal) };
}

// ---------------- Bills coming up, for Home and the bell (v3.94.1) ----------------
//
// Home's "Bills — next 2 weeks", the dashboard's upcoming panel and the due-bill notifications each
// projected every regular line forward from its last payment on their own, so they kept flagging
// what the calendar had learnt to leave out: an ended line (a cancelled membership), a spending
// budget (groceries are not due on a day), a bill charged to the card (it goes out with the card
// payment), a bill that stopped being paid. They read the calendar's own month now, so the four
// can't disagree: bills paid from an account and each card's repayment, unpaid, from a week ago to
// `days` ahead. Pure apart from its arguments.
function ymOf(iso){ return iso.slice(0, 7); }
export function upcomingBills(items, transactions, today, days, opts){
  var horizon = days == null ? 14 : days;
  var from = addDays(today, -7), to = addDays(today, horizon);
  // An unpaid bill stays visible until it is paid or dismissed — it used to vanish 8 days
  // after its due date from Needs you, the bell and the badge, so a bill missed by a fortnight
  // stopped existing anywhere. The look-back is 62 days, the same as Catch up's; the
  // stopped-bill rule in billsForMonth still retires a line nobody has paid for months.
  var back = addDays(today, -62);
  // Every month in the look-back window, not just its endpoints: an overdue bill in the
  // middle month (November, when today is in December) is still an overdue bill.
  var months = [];
  for(var m = ymOf(back); m <= ymOf(to); m = ymOf(addDays(m + "-28", 7))) months.push(m);
  // Not before a line's first logged payment: the calendar projects a bill backwards from it,
  // but months before you started tracking it aren't bills you missed (same rule as
  // billsToConfirm).
  var first = {};
  (transactions || []).forEach(function(t){
    const line = t.linkedExpenseId, date = assignedBillDate(t, line) || t.date;
    if(line && date && (!first[line] || date < first[line])) first[line] = date;
  });
  var out = [];
  months.forEach(function(m){
    var r = billsForMonth(items, transactions, m, today, opts);
    Object.keys(r.days).forEach(function(d){
      if(d > to || d < back) return;
      r.days[d].forEach(function(b){
        if(b.paid || b.dismissed || b.card || b.agent) return;
        if(d < from && !b.overdue) return;
        if(first[b.id] && d < first[b.id]) return;
        out.push({ id: b.id, what: b.what, due: d, days: daysBetween(d, today), amount: b.remaining, paidAmount:b.paidAmount || 0, overdue: d < today, estimated: !!b.estimated, computed: !!b.computed });
      });
    });
    r.cardPayments.forEach(function(p){
      if(p.paid || p.date > to || p.date < back || !(p.amount > 0)) return;
      if(p.date < from && !p.overdue) return;
      out.push({ id: "card:" + p.card, what: p.card + " payment", due: p.date, days: daysBetween(p.date, today), amount: p.amount, overdue: p.date < today, card: true, confirmed:!!p.confirmed });
    });
  });
  return out.sort(function(a, b){ return a.due < b.due ? -1 : a.due > b.due ? 1 : b.amount - a.amount; });
}
// Why a line isn't a bill to chase today: "ended", "spending", "stopped" — or "bill" when it is.
export function billLineStatus(item, transactions, today){
  if(!item || !isActiveOn(item, today)) return "ended";
  var logged = (transactions || []).filter(function(t){ return t.linkedExpenseId === item.id && t.date; })
    .sort(function(a, b){ return a.date < b.date ? -1 : 1; });
  if(lineKind(item, logged) === "spending") return "spending";
  if(logged.length && !item.endDate){
    var last = logged[logged.length - 1].date;
    if(today > addDays(last, Math.round((PERIOD_DAYS[item.freq] || 30.44) * 2.5) + 7)) return "stopped";
  }
  return "bill";
}

// v3.113.0: the bills that have fallen due and not been logged — what "Catch up" offers to
// confirm in one go. Bills paid from an account, and bills on a card too (item 274): a card bill
// arrives with the card's statement, but waiting for that leaves the card's balance and the
// month's repayment forecast short until then, so Catch up offers it — confirming one logs the
// transaction on the card, and it goes out with the card's repayment (`payOn`). A bill the
// property manager pays with theirs is still not offered. From up to `back` days ago (default 62)
// to today; a missed monthly bill appears once per month it was missed. Each: { id, what, due,
// amount, estimated, card, payOn }, oldest first.
export function billsToConfirm(items, transactions, today, opts){
  opts = opts || {};
  var from = addDays(today, -(opts.back || 62));
  var months = [];
  for(var m = ymOf(from); m <= ymOf(today); m = ymOf(addDays(m + "-28", 7))) months.push(m);
  // Not before a line's first logged payment: the calendar projects a bill backwards from it, but
  // months before you started tracking it aren't bills you missed.
  var first = {};
  (transactions || []).forEach(function(t){
    const line = t.linkedExpenseId, date = assignedBillDate(t, line) || t.date;
    if(line && date && (!first[line] || date < first[line])) first[line] = date;
  });
  var out = [];
  months.forEach(function(ym){
    var r = billsForMonth(items, transactions, ym, today, opts);
    Object.keys(r.days).forEach(function(d){
      if(d < from || d > today) return;
      r.days[d].forEach(function(b){
        // A computed mortgage repayment is a bank debit, not a bill to confirm: there is no
        // transaction to log against it, and confirming one would invent a payment.
        if(b.paid || b.dismissed || b.agent || b.computed || !(b.amount > 0)) return;
        if(first[b.id] && d < first[b.id]) return;
        out.push({ id: b.id, what: b.what, due: d, amount: b.remaining, expected:b.amount, estimated: !!b.estimated, card: b.card || "", payOn: b.payOn || "" });
      });
    });
  });
  return out.sort(function(a, b){ return a.due < b.due ? -1 : a.due > b.due ? 1 : 0; });
}

// ---------------- Card repayments from the wrong kind of account (v3.144.0) ----------------
// A repayment logged from a loan or another card: almost always the wrong account picked (an offset
// and its loan often share most of a name), and it reads as borrowing more to pay the card. `usual` is
// what it most likely came from: the card's direct-debit account, else where its other repayments came from.
var NOT_A_SOURCE = { loan: 1, credit: 1 };
export function usualCardSource(card, accounts, transfers){
  if(card.autoPayFrom) return card.autoPayFrom;
  var typeOf = {}; (accounts || []).forEach(function(a){ typeOf[a.name] = a.type; });
  var counts = {};
  (transfers || []).forEach(function(t){ if(t.to === card.name && t.from && typeOf[t.from] && !NOT_A_SOURCE[typeOf[t.from]]) counts[t.from] = (counts[t.from] || 0) + 1; });
  var best = Object.keys(counts).sort(function(a, b){ return counts[b] - counts[a]; })[0];
  return best || "";
}
export function oddCardRepayments(accounts, transfers){
  var byName = {}; (accounts || []).forEach(function(a){ byName[a.name] = a; });
  return (transfers || []).filter(function(t){
    var to = byName[t.to], from = byName[t.from];
    return to && to.type === "credit" && from && NOT_A_SOURCE[from.type];
  }).map(function(t){
    var card = byName[t.to];
    return { transfer: t, card: card.name, fromType: byName[t.from].type, usual: usualCardSource(card, accounts, transfers) };
  });
}

// ---------------- Card repayments nobody logged (v3.146.0) ----------------
// Repayment days in the last two months that have passed with no transfer to the card: a direct
// debit taken as paid (item 170), or one simply not logged yet. Each comes with what the cycle
// charged (the statement balance, as near as the app knows it) and where it's paid from, for a
// Check to log in one step. [{ card, date, amount, from, cycle, direct }], oldest first.
export function unloggedCardRepayments(accounts, transactions, transfers, today, kindOf, monthReviews){
  var ym = String(today).slice(0, 7), out = [];
  var cutoff = addDays(today, -62);
  [addMonths(ym, -2), addMonths(ym, -1), ym].forEach(function(m){
    cardPaymentsForMonth(accounts, transactions, transfers, m, today, kindOf, monthReviews).forEach(function(p){
      if(p.date > today || p.date < cutoff) return;
      if(!(p.assumed || p.overdue) || !(p.charges > 0)) return;
      var card = (accounts || []).find(function(a){ return a.name === p.card; });
      out.push({ card:p.card, date:p.date, amount:p.amount, logged:p.logged, from:p.confirmed ? p.from : card ? usualCardSource(card, accounts, transfers) : "", cycle:p.cycle, direct:!!p.assumed });
    });
  });
  return out;
}

// Compare one monthly charge with two stable earlier bills. Do not treat
// split payments, credits or variable shopping totals as a tariff change.
export function monthlyPriceChanges(lines,transactions,today){
  const months=new Map();
  for(const tx of transactions){
    if(!tx.linkedExpenseId || !tx.date || tx.date>today || tx.splitGroup) continue;
    const key=tx.linkedExpenseId;
    if(!months.has(key)) months.set(key,[]);
    months.get(key).push(tx);
  }
  const index=date=>Number(date.slice(0,4))*12+Number(date.slice(5,7));
  return lines.flatMap(line=>{
    if(!line.id || line.freq!=="Monthly" || line.computed || line.irregular || line.endDate && line.endDate<today) return [];
    const rows=months.get(line.id) || [];
    if(rows.length<3 || lineKind(line,rows)!=="bill") return [];
    rows.sort((a,b)=>b.date.localeCompare(a.date));
    const [a,b,c,d]=rows;
    if(index(today)-index(a.date)>1 || index(a.date)-index(b.date)!==1 ||
      index(b.date)-index(c.date)!==1 || (d && index(d.date)===index(c.date))) return [];
    const previous=Number(b.amount), latest=Number(a.amount);
    if(!(previous>0 && previous===Number(c.amount) && latest-previous>=Math.max(2,previous*.03))) return [];
    return [{line,previous,latest,date:a.date,annual:Math.round((latest-previous)*1200)/100}];
  }).sort((a,b)=>b.annual-a.annual);
}

// A posting date is evidence, not permission to change a contractual due date.
// Gregorian Easter (Meeus/Jones/Butcher). A calendar hint is never evidence of payment.
function easterSunday(year){
  const a=year%19,b=Math.floor(year/100),c=year%100;
  const f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3);
  const h=(19*a+b-Math.floor(b/4)-g+15)%30;
  const l=(32+2*(b%4)+2*Math.floor(c/4)-h-c%4)%7;
  const m=Math.floor((a+11*h+22*l)/451);
  const day=h+l-7*m+114;
  return new Date(Date.UTC(year,Math.floor(day/31)-1,day%31+1)).toISOString().slice(0,10);
}

export function postingHoliday(date,region){
  const d=parseCalendarDate(date), year=d.getFullYear(), month=d.getMonth()+1, day=d.getDate();
  if(["01-01","01-26","04-25","12-25","12-26"].includes(date.slice(5))) return true;
  if([-2,1].includes(daysBetween(date,easterSunday(year)))) return true;
  const monday=d.getDay()===1, first=monday && day<=7, second=monday && day>=8 && day<=14;
  if(month===1 && monday && [2,3,27,28].includes(day)) return true;
  if(month===12 && (day===27 || day===28) && [1,2].includes(d.getDay())) return true;
  if(month===6 && second && ["NSW","VIC","ACT","SA","NT","TAS"].includes(region)) return true;
  if(month===10 && first && ["NSW","ACT","SA","QLD"].includes(region)) return true;
  if(month===5 && first && ["QLD","NT"].includes(region)) return true;
  if(month===3 && second && ["VIC","ACT","SA","TAS"].includes(region)) return true;
  return region==="WA" && first && [3,6].includes(month);
}

export function postingEvidence(days,transactions,asOf,region,localDates=[]){
  const groups=new Map();
  for(const b of Object.values(days).flat()){
    if(b.computed || b.dismissed || b.agent || !b.paid || b.paymentId || b.date>asOf) continue;
    if(!groups.has(b.id)) groups.set(b.id,[]);
    groups.get(b.id).push(b);
  }
  const matches=new Map();
  for(const tx of transactions){
    if(!tx.date || tx.date>asOf || !(tx.amount>0) || tx.billOccurrence || tx.splitGroup) continue;
    const bills=groups.get(tx.linkedExpenseId);
    if(!bills) continue;
    const nearby=bills.filter(b=>Math.abs(daysBetween(tx.date,b.date))<=PAID_WINDOW_DAYS);
    if(nearby.length!==1) continue;
    const bill=nearby[0];
    if(!matches.has(bill)) matches.set(bill,[]);
    matches.get(bill).push(tx);
  }
  return [...matches].flatMap(([bill,rows])=>{
    if(rows.length!==1) return [];
    const tx=rows[0];
    const delta=Math.round((tx.amount-bill.amount)*100)/100;
    const shifted=tx.date!==bill.date && ([0,6].includes(parseCalendarDate(bill.date).getDay()) ||
      postingHoliday(bill.date,region) || localDates.includes(bill.date));
    return delta || shifted?[{name:bill.what,due:bill.date,date:tx.date,amount:Number(tx.amount),delta,shifted,id:tx.id}]:[];
  });
}

// Remove the import from the inferred calendar before asking which instalment it covers.
export function instalmentChoices(line,rows,tx,opts={}){
  if(!line || !tx.date || tx.linkedExpenseId!==line.id || tx.billOccurrence || tx.project || tx.trip ||
    tx.splitGroup || tx.forProperty || tx.refundOf || !(tx.amount>0) || line.computed) return [];
  const others=rows.filter(r=>r!==tx && r.linkedExpenseId===line.id);
  return [-1,0,1].flatMap(n=>{
    const month=addMonths(tx.date.slice(0,7),n);
    const calendar=billsForMonth([line],others,month,tx.date,opts);
    return Object.values(calendar.days).flat().filter(b=>b.id===line.id && !b.agent && !b.dismissed &&
      !b.paid && b.remaining>=Number(tx.amount) && (b.amount>Number(tx.amount) || b.paidAmount>0) &&
      Math.abs(daysBetween(b.date,tx.date))<=31);
  }).sort((a,b)=>Math.abs(daysBetween(a.date,tx.date))-Math.abs(daysBetween(b.date,tx.date)));
}
