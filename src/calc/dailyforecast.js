import { confirmedCardRepayments } from "./cardstatement.js";
import { salaryForecastReceipts } from "./received.js";
// ---------------- Balance forecast by the day (v3.180.0, item 206) ----------------
//
// The 12-month forecast is monthly and household-wide; what goes wrong in real life is one account on
// one day — rent out on the 1st, pay in on the 3rd. For an everyday account: today's balance (rolled
// forward from the last recorded one), then each day for 90 days —
//   pay   — what's landed in this account before (state.incomeLog), on its own rhythm, at its last amount;
//   bills — the bills calendar's bills paid from this account, and the card repayments it usually makes;
//   spending — the account's usual day-to-day spending (the last 90 days, bills left out), spread evenly.
// It says where the balance is lowest and whether that's under the buffer the person set (account.buffer).
// dailyBalance is pure; accountForecast gathers its inputs from a state.

import { billsForMonth, usualCardSource } from "./bills.js";
import { accountFor } from "./accountlinks.js";
import { accountBalance, rolledBalance } from "./accounts.js";
import { cadenceOf } from "./recurring.js";
import { nextCharge } from "./subscriptions.js";
import { autoPayEvents, autoPayLineIds } from "./autopay.js";
import { eventPaymentSchedule, purchaseBillCommitments, settlementCommitments } from "./liquidity.js";
import { isPropertyMoney, propertyCache } from "./propertymoney.js";
import { isActiveOn, nextPayDate } from "./ledger.js";
import { habitForecast, spendingBillLines } from "./spendinghabits.js";

const FORECAST_DAYS = 90;
function r2(n){ return Math.round(n * 100) / 100; }
function addDays(iso, n){ var d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function addMonthsYm(ym, n){ var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) - 1 + n; return (y + Math.floor(m / 12)) + "-" + String(((m % 12) + 12) % 12 + 1).padStart(2, "0"); }

// inp: { start, today, days, events: [{ date, amount (+ in, − out), what, kind }], spendDaily, buffer }
// → { points: [{ date, balance, events }], lowest: { date, balance }, below: first point under the buffer
//    or null, end }. Day 0 applies outstanding commitments due today. Recorded movements are already in today's balance.
export function dailyBalance(inp){
  var days = inp.days || 90, bal = Number(inp.start) || 0, spend = Number(inp.spendDaily) || 0;
  var byDate = {};
  (inp.events || []).forEach(function(e){
    if(e && (e.date > inp.today || (e.includeToday && e.date === inp.today))) (byDate[e.date] = byDate[e.date] || []).push(e);
  });
  const dueToday = byDate[inp.today] || [];
  bal += dueToday.reduce((sum, entry) => sum + entry.amount, 0);
  var points = [{ date: inp.today, balance: r2(bal), events: dueToday }], lowest = points[0], below = null;
  var buffer = inp.buffer != null && inp.buffer !== "" ? Number(inp.buffer) : null;
  if(buffer != null && bal < buffer) below = points[0];
  for(var i = 1; i <= days; i++){
    var d = addDays(inp.today, i), ev = byDate[d] || [];
    bal += ev.reduce(function(s, e){ return s + Number(e.amount); }, 0) - spend;
    var p = { date: d, balance: r2(bal), events: ev };
    points.push(p);
    if(p.balance < lowest.balance) lowest = p;
    if(buffer != null && !below && p.balance < buffer) below = p;
  }
  return { points: points, lowest: { date: lowest.date, balance: lowest.balance }, below: below ? { date: below.date, balance: below.balance } : null,
    end: points[points.length - 1].balance, buffer: buffer };
}

// Pay into the account: each kind of money received there (by its target, else its description) that
// keeps a rhythm, at its latest amount, on the dates after today it would land.
export function payEvents(incomeLog, accountName, today, end, schedules){
  var groups = {};
  (incomeLog || []).forEach(function(r){
    if(!r || r.account !== accountName || !r.date || !(Number(r.amount) > 0) || r.date > today) return;
    var k = r.target || r.what || "";
    (groups[k] = groups[k] || []).push(r);
  });
  var out = [];
  Object.keys(groups).forEach(function(k){
    var g = groups[k].slice().sort(function(a, b){ return a.date < b.date ? -1 : 1; });
    var last = g[g.length - 1];
    const scheduled = schedules?.income?.filter(row => !row.computed && !row.irregular &&
      k === (row.incomeType === "Gross" ? "net:" + row.person : "income:" + row.id));
    if(scheduled?.length && scheduled.every(row => row.endDate && row.endDate <= today)) return;
    const active = scheduled?.filter(row => isActiveOn(row,today)) || [];
    const line = active.length === 1 && last.date >= addDays(today,-35) ? active[0] : null;
    let due = nextPayDate(line,schedules?.transactions,addDays(today,1));
    if(due){
      if(last.date >= addDays(due,-2)) due = nextPayDate(line,schedules?.transactions,addDays(due,1));
      while(due && due <= end && isActiveOn(line,due)){
        out.push({ date:due, amount:Number(last.amount), what:last.what || "Pay", kind:"pay" });
        due = nextPayDate(line,schedules?.transactions,addDays(due,1));
      }
      return;
    }
    var freq = cadenceOf(g.map(function(r){ return r.date; }));
    if(!freq) return;
    var d = last.date;
    for(var guard = 0; guard < 120; guard++){
      d = nextCharge(d, freq, d);
      if(d > end) break;
      if(d > today) out.push({ date: d, amount: Number(last.amount), what: last.what || "Pay", kind: "pay" });
    }
  });
  return out;
}

// The account's inputs from a state: { start, events, spendDaily, buffer, payFound, billCount }.
export function forecastInputs(st, account, today, days, opts){
  opts = opts || {};
  var end = addDays(today, days), name = account.name;
  var accountOf = opts.accountOf || function(t){ return t.account || ""; };
  var start = rolledBalance(account, { household:st, today:today, accountOf:accountOf }).balance;
  // A Budget line an automatic payment stands for is drawn as that payment, not twice (v3.196.0).
  var apLines = autoPayLineIds(st);
  var items = (opts.items || st.shared || []).filter(function(i){ return !(i && apLines[i.id]); });
  var events = payEvents(salaryForecastReceipts(st), name, today, end, opts.usePaySchedules ? st : null);
  var payFound = events.length > 0;
  var autoPays = autoPayEvents(st, name, today, end);
  events = events.concat(autoPays);
  const futureEventsOnAccount = new Set((st.transactions || []).filter(tx => tx.project && tx.date > today &&
    tx.date <= end && (tx.accountId === account.id || accountOf(tx) === name)).map(tx => tx.project));
  for(const project of st.projects || []){
    if(!futureEventsOnAccount.has(project.id) && !(project.items || []).some(item => item.paymentAccountId && item.paymentAccountId === account.id)) continue;
    const { dated } = eventPaymentSchedule(st, project, today);
    for(const entry of dated){
      if(entry.accountId !== account.id || !entry.accountId || entry.date > end) continue;
      const date = entry.date < today ? today : entry.date;
      events.push({ ...entry, date, includeToday: !entry.transactionId });
    }
  }
  const settlements = settlementCommitments(st, today);
  for(const entry of settlements){
    if(entry.accountId && entry.accountId === account.id && entry.date >= today && entry.date <= end && entry.amount){
      const { date, what, amount, kind, purchaseId } = entry;
      events.push({ date, what, amount, kind, purchaseId, includeToday:true });
    }
  }
  const unpricedPurchaseBills = [];
  for(const entry of settlements.flatMap(settlement => settlement.payments).concat(purchaseBillCommitments(st, today))){
    if(entry.accountId !== account.id || !entry.date || entry.date > end) continue;
    if(entry.amount) events.push({ ...entry, includeToday:true });
    else if(entry.pending) unpricedPurchaseBills.push(entry);
  }
  // Scheduled movements: a transfer dated in the window, and a spending transaction dated
  // ahead (a mortgage logged as a future transfer is the usual case — the forecast used to be
  // blind to it). A transfer to a credit card is left out: the card's repayment forecast
  // covers that payment. This used to live only in the shortfall card (calc/cashshortfall.js),
  // so the two Today cash cards disagreed about the same account.
  for(const row of st.transfers || []){
    if(!row.date || row.date <= today || row.date > end || !(Number(row.amount) > 0)) continue;
    const to = accountFor(row, "to", st);
    if(to?.type === "credit") continue;
    if(accountFor(row, "from", st)?.id === account.id) events.push({ date: row.date, amount: -Number(row.amount), what: row.what || "Scheduled transfer", kind: "transfer" });
    if(to?.id === account.id) events.push({ date: row.date, amount: Number(row.amount), what: row.what || "Scheduled transfer", kind: "transfer" });
  }
  for(const row of st.transactions || []){
    if(!row.date || row.date <= today || row.date > end || row.project || accountOf(row) !== name || !(Number(row.amount) > 0)) continue;
    events.push({ date: row.date, amount: -Number(row.amount), what: row.what || "Scheduled spending", kind: "spend" });
  }
  // Bills from the calendar, month by month across the window.
  var billCount = 0;
  let firstUnassignedBillId;
  const unassignedCards = [], unassignedBills = [];
  const trackCoverage = opts.trackCoverage || opts.commitmentsDueToday;
  const appendCard = (payment, date, payer) => {
    if(trackCoverage && !st.accounts?.some(row => row.name === payer)) unassignedCards.push(payment.card);
    if(payer === name){
      events.push({ date, amount:-payment.amount, what:payment.card + " payment", kind:"card",
        includeToday:!!opts.commitmentsDueToday || !!payment.confirmed });
      billCount++;
    }
  };
  const confirmedCardPayments = confirmedCardRepayments(st.accounts, st.transfers, st.monthReviews, today);
  for(const payment of confirmedCardPayments){
    if(!payment.paid && !payment.superseded && payment.date <= end) appendCard(payment, payment.date < today ? today : payment.date, payment.from);
  }
  const oldestPartial = addDays(today, -62);
  const hasEarlierPayment = (st.transactions || []).some(tx => tx.billOccurrence?.due >= oldestPartial && tx.billOccurrence.due < today);
  for(var ym = (hasEarlierPayment ? oldestPartial : today).slice(0, 7); ym <= end.slice(0, 7); ym = addMonthsYm(ym, 1)){
    var m = billsForMonth(items, st.transactions, ym, today, { accounts: st.accounts, transfers: st.transfers, monthReviews:st.monthReviews, confirmedCardPayments });
    Object.keys(m.days).forEach(function(d){
      if(d < oldestPartial || d > end) return;
      m.days[d].forEach(function(b){
        if(b.paid || b.card || b.agent) return;
        const overdueBalance = d <= today && b.paidAmount > 0;
        if((d < today || (d === today && !opts.commitmentsDueToday)) && !overdueBalance) return;
        if(trackCoverage && !st.accounts?.some(row => row.name === b.account)){
          if(!unassignedBills.length) firstUnassignedBillId = b.id;
          unassignedBills.push(b.what);
        }
        if(b.account !== name) return;
        events.push({ date: overdueBalance ? today : d, amount: -b.remaining, what: b.what, kind: "bill", id: b.id,
          includeToday:overdueBalance || !!opts.commitmentsDueToday, ...(overdueBalance && d < today ? { dueDate:d } : {}) }); billCount++;
      });
    });
    m.cardPayments.forEach(function(p){
      if(p.confirmed || (p.paid && !(opts.commitmentsDueToday && p.assumed)) || !(p.amount > 0) || p.date < today || (p.date === today && !opts.commitmentsDueToday) || p.date > end) return;
      var card = (st.accounts || []).find(function(a){ return a.name === p.card; });
      const payer = card && usualCardSource(card, st.accounts, st.transfers);
      appendCard(p, p.date, payer);
    });
  }
  // A scheduled transfer that pays a bill the calendar already counts (same day, same amount)
  // is the same money, not a second debit — and a future transaction on a bill line is that
  // bill's own payment, counted the same way.
  var billKeys = new Set(events.filter(function(e){ return e.kind === "bill" || e.kind === "card"; }).map(function(e){ return e.date + "|" + e.amount; }));
  events = events.filter(function(e){ return (e.kind !== "transfer" && e.kind !== "spend") || !billKeys.has(e.date + "|" + e.amount); });
  // Day-to-day spending: the last 90 days on this account, less what went to bills.
  const billLines = spendingBillLines(items, st.transactions);
  const habits = habitForecast(st, account, today, end, items, billLines, accountOf);
  events = events.concat(habits.events);
  var from = addDays(today, -90), spent = 0, property = propertyCache(st);
  (st.transactions || []).forEach(function(t){
    if(!t || !t.date || t.date <= from || t.date > today || accountOf(t) !== name) return;
    if(t.project || isPropertyMoney(t, st, property) || billLines.has(t.linkedExpenseId) || habits.replaced.has(t)) return;
    spent += Number(t.amount) || 0;
  });
  return { start: start, events: events, spendDaily: r2(Math.max(0, spent) / 90), buffer: account.buffer, payFound: payFound,
    billCount: billCount + autoPays.length, unpricedPurchaseBills, unassignedCards, unassignedBills, firstUnassignedBillId };
}

export function forecastBalanceStatus(st, account, today){
  const balance = accountBalance(account, st);
  if(balance.balance == null || !balance.date || balance.date > today) return "missing";
  return balance.date < addDays(today, -35) ? "stale" : "current";
}

export function hasForecastBuffer(account){
  return account.buffer != null && account.buffer !== "" && Number.isFinite(Number(account.buffer)) && Number(account.buffer) >= 0;
}

export function forecastPaymentIssue(input){
  if(input.unassignedCards.length) return { issue:"card", label:input.unassignedCards[0] };
  if(input.unassignedBills.length) return { issue:"bill", label:input.unassignedBills[0], lineId:input.firstUnassignedBillId };
  if(input.unpricedPurchaseBills.length) return { issue:"commitment" };
  return null;
}

export function accountForecast(st, account, today, days, opts){
  days = days || FORECAST_DAYS;
  var inp = forecastInputs(st, account, today, days, { ...opts, trackCoverage:true });
  if(inp.start == null) return null;
  var f = dailyBalance({ start: inp.start, today: today, days: days, events: inp.events, spendDaily: inp.spendDaily, buffer: inp.buffer });
  f.spendDaily = inp.spendDaily; f.payFound = inp.payFound; f.billCount = inp.billCount; f.account = account.name;
  return { ...f, paymentIssue:forecastPaymentIssue(inp), unpricedPurchaseBills:inp.unpricedPurchaseBills };
}
// Everyday accounts whose lowest point in the next 90 days is under their buffer.
export function supportsDailyForecast(account){
  return ["everyday", "savings", "offset"].includes(account?.type);
}

export function purchaseCashCheck(st, purchase, today, opts){
  const plan = settlementCommitments({ ...st, purchases:[purchase] }, today)[0];
  const end = addDays(today, FORECAST_DAYS);
  const settlement = {
    date:plan.date, amount:plan.amount, accountId:plan.accountId, kind:"settlement",
    what:"Cash to bring at settlement", pending:!(plan.figures.price > 0), dueDate:plan.date
  };
  const entries = [...plan.payments, settlement];
  const undated = [];
  for(const project of st.projects || []){
    if(project.purchaseId !== purchase.id) continue;
    const { dated, rest } = eventPaymentSchedule(st, project, today);
    for(const entry of dated){
      if(entry.amount < 0) entries.push({ ...entry, dueDate:entry.date, date:entry.date < today ? today : entry.date });
    }
    if(rest > 0) undated.push({ id:project.id, name:project.name, amount:rest });
  }
  entries.sort((a,b) => (a.date || "9999").localeCompare(b.date || "9999"));

  const accounts = new Map((st.accounts || []).map(account => [account.id, account]));
  const forecasts = new Map();
  const groups = new Map();
  let settlementGroup;
  for(const entry of entries){
    const due = entry.dueDate || entry.date;
    const phase = !plan.date || !due ? "other" : due < plan.date ? "before" : due === plan.date ? "at" : "after";
    const key = JSON.stringify([phase, entry.date, entry.accountId || ""]);
    if(!groups.has(key)){
      const account = accounts.get(entry.accountId);
      let status = "projected", balance = null;
      if(!entry.date) status = "undated";
      else if(entry.date < today) status = "past";
      else if(entry.date > end) status = "outside";
      else if(!entry.accountId) status = "unassigned";
      else if(!supportsDailyForecast(account)) status = "unavailable";
      else{
        if(!forecasts.has(account.id)){
          const forecast = accountForecast(st, account, today, FORECAST_DAYS, opts);
          forecasts.set(account.id, new Map((forecast?.points || []).map(point => [point.date, point.balance])));
        }
        balance = forecasts.get(account.id).get(entry.date) ?? null;
        if(balance === null) status = "no-balance";
      }
      groups.set(key, { phase, date:entry.date, account, status, balance, payments:[] });
    }
    const group = groups.get(key);
    group.payments.push(entry);
    if(entry === settlement) settlementGroup = group;
  }
  return { date:plan.date, amount:settlement.pending ? null : -plan.amount, groups:[...groups.values()], settlement:settlementGroup,
    undated, toConfirm:plan.figures.toConfirm };
}

export function forecastAccountOptions(st, selected){
  const options = [{ value: "", label: "No account assigned" }];
  for(const account of st.accounts || []){
    if(supportsDailyForecast(account)) options.push({ value: account.id, label: account.name });
  }
  if(selected && !options.some(option => option.value === selected)) options.push({ value: selected, label: "Account unavailable" });
  return options;
}

export function forecastWarnings(st, today, opts){
  return (st.accounts || []).filter(function(a){ return supportsDailyForecast(a) && a.buffer != null && a.buffer !== ""; }).map(function(a){
    var f = accountForecast(st, a, today, 90, opts);
    return f && f.below ? { account: a, forecast: f } : null;
  }).filter(Boolean);
}
