import { billsForMonth, postingEvidence, monthlyPriceChanges } from "./bills.js";
import { monthBounds, shiftMonth } from "../lib/calendar.js";
import { cardStatementActivity, cardStatementTotal, cardStatementsInMonth, setCardStatement } from "./cardstatement.js";
import { state } from "../state.js";
import { currentStatementCycle, plannedBudgetInWindow, lastPayDate } from "./ledger.js";
import { incomeActuals, receivedFor } from "./received.js";
import { dataHealthChecks } from "./health.js";
import { accountBalance, forEachAccountMovement, isOwedType } from "./accounts.js";
import { claimItems } from "./claims.js";
import { localDateStr } from "../lib/format.js";
import { spendingTransactions } from "./propertymoney.js";

// ---------------- The monthly review (v3.54.0) ----------------
//
// Everything from the last few releases — income received, the bank import, Checks — only stays
// accurate if someone feeds it, and the easiest way to make that happen is one short pass a month
// that asks for exactly what's missing. Four parts, for one calendar month:
//
//   1. money in: each regular income line, received against planned, flagging what's not logged
//   2. card statements: each credit card's statement that closed in the month, the charges logged
//      in it against what the statement says (typed in), so a gap points at missing transactions
//   3. checks: what Accounts → Checks says needs fixing
//   4. the month against the plan: income, spending by category, and what was saved
//
// state.monthReviews[ym] = { statements: {accountName: amount}, done: "YYYY-MM-DD" }.
// `accountOf` / `categoryOf` resolve a transaction through its linked line (components/expenses-lines.js
// owns that), passed in so this stays a calc module.
export var MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function monthLabel(ym){ return MONTH_NAMES[Number(ym.slice(5, 7)) - 1] + " " + ym.slice(0, 4); }
export { monthBounds, shiftMonth };
// The month a review is for: last month, until it's been reviewed — then this one.
export function reviewMonth(today){
  today = today || localDateStr();
  var last = shiftMonth(today.slice(0, 7), -1);
  var rec = state.monthReviews && state.monthReviews[last];
  return rec && rec.done ? today.slice(0, 7) : last;
}
// The statement that closed within the month: the cycle containing the month's last day, or the
// one before it if that cycle runs past the month.
export function statementInMonth(startDay, ym){
  var end = monthBounds(ym).end;
  var c = currentStatementCycle(startDay || 1, end);
  if(c.end > end){
    var before = new Date(Date.parse(c.start) - 86400000).toISOString().slice(0, 10);
    c = currentStatementCycle(startDay || 1, before);
  }
  return c;
}

function roundMoney(amount){ return Math.round(amount * 100) / 100; }

export function canReviewBankBalance(account){
  return !!account?.id && ["everyday", "savings", "offset", "credit"].includes(account.type);
}

// A cash statement with a running balance can supply its own opening balance
// on the first row. This still works when there is no earlier app snapshot.
export function bankStatementOpening(rows){
  if(!rows.length) return null;
  const newestFirst = rows[0].date > rows[rows.length - 1].date;
  const first = rows.reduce((best, row) => row.date < best.date || (newestFirst && row.date === best.date) ? row : best);
  if(first.balance == null || !Number.isFinite(first.balance)) return null;
  const movement = first.direction === "credit" ? first.amount : -first.amount;
  return { date:first.date, balance:roundMoney(first.balance - movement) };
}

export function setBankStatement(st, ym, accountId, statement){
  const reviews = st.monthReviews || (st.monthReviews = {});
  const review = reviews[ym] || (reviews[ym] = {});
  const saved = review.bankStatements || (review.bankStatements = {});
  const before = Object.hasOwn(saved, accountId) ? saved[accountId] : undefined;
  if(statement) Object.defineProperty(saved, accountId, { value:statement, enumerable:true, configurable:true, writable:true });
  else delete saved[accountId];
  return { ym, accountId, before, statement };
}

export function recordBankStatement(st, account, closing, rows){
  if(!canReviewBankBalance(account) || !closing) return null;
  const ym = closing.date.slice(0, 7);
  const before = st.monthReviews?.[ym]?.bankStatements?.[account.id];
  if(before && before.date > closing.date) return null;
  const balance = isOwedType(account.type) ? Math.abs(closing.balance) : closing.balance;
  const opening = account.type === "credit" ? null : bankStatementOpening(rows);
  return setBankStatement(st, ym, account.id, { date:closing.date, balance, opening });
}

export function bankBalanceReview(ym, opts = {}){
  const st = opts.household || state;
  const dates = st.monthReviews?.[ym]?.bankStatements || {};
  const accounts = (st.accounts || []).filter(canReviewBankBalance);
  const accountOf = opts.accountOf || (t => t.account || "");
  const toReview = new Map();
  const rows = accounts.map(account => {
    const recorded = accountBalance(account, st);
    const statement = Object.hasOwn(dates, account.id) ? dates[account.id] : null;
    const row = { account, recorded, statement, from:"", opening:null, movements:{ spending:0, income:0, transfers:0 }, calculated:null, gap:null };
    if(!statement) return row;
    const earlier = recorded.history.reduce((best, entry) =>
      entry.date < statement.date && Number.isFinite(Date.parse(entry.date)) && (!best || entry.date > best.date) && entry.value != null && Number.isFinite(Number(entry.value)) ? entry : best, null);
    if(earlier){
      row.opening = { date:earlier.date, balance:Number(earlier.value) };
      row.from = new Date(Date.parse(earlier.date) + 86400000).toISOString().slice(0, 10);
    }else if(statement.opening){
      row.opening = statement.opening;
      row.from = statement.opening.date;
    }
    if(row.opening) toReview.set(account.name, row);
    return row;
  });
  if(toReview.size) forEachAccountMovement(st, accountOf, (name, date, amount, kind) => {
    const row = toReview.get(name);
    if(row && date >= row.from && date <= row.statement.date) row.movements[kind] += amount;
  });
  for(const row of toReview.values()){
    const movements = Object.values(row.movements).reduce((total, amount) => total + amount, 0);
    row.calculated = roundMoney(row.opening.balance + (row.recorded.owed ? -movements : movements));
    row.gap = roundMoney(row.statement.balance - row.calculated);
  }
  return rows;
}

// The income rows behind one income target, for working out when its payday falls: a
// take-home target's Gross rows (the synthetic net row carries no schedule — the Gross row
// it was computed from does), a Net row itself, a property's rent rows.
function incomeLinesFor(target){
  if(!target) return [];
  if(target.kind === "net"){
    var person = target.key.slice(4);
    return (state.income || []).filter(function(i){ return i.person === person && i.incomeType === "Gross"; });
  }
  if(target.kind === "income") return (state.income || []).filter(function(i){ return i.id === target.key.slice(7); });
  if(target.kind === "rent"){
    var p = (state.properties || []).find(function(x){ return x.id === target.key.slice(5); });
    return (p && p.income) || [];
  }
  return [];
}
// The most recent scheduled payday on or before `today` for each of a target's rows, where
// the row says enough to know one (a pay day, weekday or anchor). Rows with no schedule
// don't count either way: the target is unknown, not early or late.
function scheduledPaydays(target, today){
  return incomeLinesFor(target).map(function(l){ return lastPayDate(l, state.incomeLog, today); })
    .filter(function(d){ return d != null; });
}

export function monthReview(ym, opts){
  opts = opts || {};
  var accountOf = opts.accountOf || function(t){ return t.account || ""; };
  var items = opts.items || claimItems();
  var rec = (state.monthReviews && state.monthReviews[ym]) || {};
  var today = opts.today || localDateStr();

  const targets=incomeActuals(ym);
  // Irregular targets use an annual window. Read the actual calendar month separately.
  // Distributions stay in investment reporting as they may have been reinvested.
  const window=monthBounds(ym);
  const extras=targets.filter(t=>t.irregular && t.kind!=="payout").flatMap(t=>
    receivedFor(t.key,window.start,window.end).map(row=>({label:t.label,date:row.date,amount:Number(row.amount)||0})));
  const extraReceived=roundMoney(extras.reduce((sum,row)=>sum+row.amount,0));
  var income = targets.filter(function(r){ return !r.irregular && r.kind !== "payout"; }).map(row => {
    const due = ym === today.slice(0,7) ? scheduledPaydays(row,today) : [];
    const lines=incomeLinesFor(row);
    // Rent and variable-cadence receipts accumulate until the month closes.
    const monthlyDue=row.kind!=="rent" && lines.length>0 && lines.every(line=>line.freq==="Monthly" && !line.variable) &&
      (!due.length || due.every(date=>date>=ym+"-01"));
    return { ...row, variable:row.kind==='rent' || lines.some(line=>line.variable), monthlyDue, expectedLater:!row.rows.length && ym===today.slice(0,7) && (lines.some(line=>line.variable) || due.length > 0 && due.every(last => last < ym + "-01")) };
  });
  const incomeDifferences=income.filter(row=>row.rows.length && row.planned>0 &&
    Math.round(Math.abs(row.received-row.planned)*100)>200 && (row.monthlyDue || ym<today.slice(0,7) || (!row.variable && row.received>row.planned)))
    .map(row=>{
      const signature=JSON.stringify([row.key,row.planned,row.received]);
      return {key:row.key,signature,reason:rec.incomeReasons?.[signature] || "",accepted:rec.acceptedIncome?.includes(signature)===true};
    });
  var incReceived = income.reduce(function(s, r){ return s + r.received; }, 0);
  var incPlanned = income.reduce(function(s, r){ return s + r.planned; }, 0);
  // Pay still to come this month (current month only — for a past month it is overdue, not
  // coming): the planned amount of each line with nothing logged yet whose payday has not
  // fallen due this month. A line whose payday passed with nothing logged is missing pay, not
  // pay still to come, and a line with unknown schedule says nothing here (missingIncome
  // still flags it).
  var payStillToCome = ym === today.slice(0, 7) ? Math.round(income.reduce(function(s, r){
    if(r.rows.length) return s;
    var due = scheduledPaydays(r, today);
    if(!due.length) return s;
    return due.every(function(last){ return last < ym + "-01"; }) ? s + Math.max(0, r.planned - r.received) : s;
  }, 0) * 100) / 100 : 0;
  // Missing means a payday has actually passed with nothing logged — not merely that the
  // month's pay hasn't arrived yet. A line whose schedule the app doesn't know keeps the old
  // behaviour (still flagged), so an unconfigured line is never silently excused.
  var missingIncome = income.filter(function(r){
    if(r.rows.length || r.expectedLater) return false;
    var due = scheduledPaydays(r, today);
    if(!due.length) return true;
    return due.some(function(last){ return last >= ym + "-01"; });
  }).length;

  const statements = (state.accounts || []).filter(a => a.type === "credit").flatMap(account => {
    const imported = cardStatementsInMonth(state, ym, account.id);
    const cycle = statementInMonth(account.statementStartDay, ym);
    const savedTotal = rec.statementsById?.[account.id] ?? rec.statements?.[account.name];
    const periods = imported.length ? imported : [cycle];
    return periods.map(period => {
      const verified = Array.isArray(period.entries);
      const activity = verified ? cardStatementActivity(state, account, period, accountOf) : {
        logged:roundMoney((state.transactions || []).reduce((sum, tx) => {
          return tx.date >= period.start && tx.date <= period.end && accountOf(tx) === account.name
            ? sum + (Number(tx.amount) || 0) : sum;
        }, 0))
      };
      const total = imported.length ? period.override ?? (verified ? cardStatementTotal(period) : null) : savedTotal ?? null;
      return { ...activity, account:account.name, start:period.start, end:period.end, statement:total,
        imported:imported.length > 0, verified, manualDates:period.manualDates,
        gap:total == null ? null : roundMoney(total - activity.logged) };
    });
  });

  const asOf=ym<today.slice(0,7)?monthBounds(ym).end:today;
  const bills=billsForMonth(items,state.transactions,ym,asOf,state);
  const postings=postingEvidence(bills.days,state.transactions,today,state.reviewPreferences?.region,state.reviewPreferences?.localDates);
  const paymentChecks=[
    ...Object.values(bills.days).flat().filter(b=>!b.dismissed && !b.agent && !b.computed && b.date<=asOf &&
      (b.remaining>0 && b.paidAmount>0 || b.paidAmount>b.amount)).map(b=>({
        name:b.what,date:b.date,detail:b.remaining?"Partial payment":"Above plan",amount:b.remaining || b.paidAmount-b.amount})),
    ...bills.cardPayments.filter(b=>b.overdue && b.amount>0).map(b=>({name:b.card,date:b.date,
      detail:b.logged?"Partial repayment":"No matching transfer",amount:b.amount})),
    ...monthlyPriceChanges(items,state.transactions,asOf).filter(b=>b.date.startsWith(ym))
      .map(b=>({name:b.line.what,date:b.date,detail:"Monthly increase",amount:b.latest-b.previous}))
  ];
  var checks = dataHealthChecks({ items: items, today: opts.today }).filter(function(c){ return c.severity !== "info"; });
  const spending=monthReviewSpending(state,ym,items,opts.categoryOf);
  const totals={income:roundMoney(incReceived+extraReceived),spent:spending.spent,reserves:spending.reserveSpent};
  const changes=rec.done && rec.totals ? Object.entries(totals).filter(([key,value])=>
    Number.isFinite(rec.totals[key]) && rec.totals[key]!==value).map(([key,value])=>({
      label:{income:"Receipts",spent:"Spending",reserves:"Set-asides"}[key],before:rec.totals[key],value
    })) : [];
  return {
    ym: ym, label: monthLabel(ym), done: rec.done || null, changes,
    extras, extraReceived, regularReceived:roundMoney(incReceived),
    income: income, incomeReceived: roundMoney(incReceived+extraReceived), incomePlanned: Math.round(incPlanned * 100) / 100,
    payStillToCome: payStillToCome,
    incomeDifferences, missingIncome: missingIncome,
    statements: statements, checks: checks, paymentChecks, postings,
    ...spending
  };
}

// The monthly review's comparison, shared with Reports. Use posted amounts for the review and
// report set-aside spending separately, since its allowance covers the year.
export function monthReviewSpending(st, ym, items = claimItems(), categoryOf = t => t.category || ""){
  var range = monthBounds(ym);
  var txns = spendingTransactions(st).filter(t => t.date >= range.start && t.date <= range.end);
  var groups = new Map();
  var group = function(category){
    if(!groups.has(category)) groups.set(category, { category: category, planned: 0, actual: 0, rows: [] });
    return groups.get(category);
  };
  var reserveIds = new Set(items.filter(i => i.irregular && i.id).map(i => i.id));
  var plannedSpend = 0;
  items.forEach(i => {
    if(i.irregular) return;
    var monthly = plannedBudgetInWindow(i, range.start, range.end);
    if(!monthly) return;
    group(i.category || "Uncategorised").planned += monthly;
    plannedSpend += monthly;
  });
  var reserveSpent = 0, spent = 0, counted = 0;
  var reserveRows = [];
  txns.forEach(t => {
    var amount = Number(t.amount) || 0;
    if(reserveIds.has(t.linkedExpenseId)){ reserveSpent += amount; reserveRows.push(t); return; }
    var c = group(categoryOf(t) || "Uncategorised");
    c.actual += amount;
    c.rows.push(t);
    spent += amount;
    counted++;
  });
  var round = n => Math.round(n * 100) / 100;
  var categories = [...groups.values()].map(c => ({ ...c, planned: round(c.planned), actual: round(c.actual) }))
    .filter(c => c.actual || c.planned || c.rows.length).sort((a, b) => (b.actual - b.planned) - (a.actual - a.planned));
  return {
    categories: categories, spent: round(spent), plannedSpend: round(plannedSpend),
    // Only the transactions inside the Spent total: a set-aside (pot) payment is judged over
    // its year, not this month, so counting it beside the meter overstated the month's tally.
    reserveSpent: round(reserveSpent), reserveRows: reserveRows, transactions: counted
  };
}

export function setStatementAmount(ym, account, amount, closing){
  if(!state.monthReviews || typeof state.monthReviews !== "object") state.monthReviews = {};
  var rec = state.monthReviews[ym] || (state.monthReviews[ym] = {});
  if(!rec.statements) rec.statements = {};
  const id = (state.accounts || []).find(row => row.name === account)?.id;
  const statements = cardStatementsInMonth(state, ym, id);
  const imported = closing ? statements.find(row => row.end === closing) : statements.at(-1);
  if(closing && !imported) return;
  if(imported){
    const next = { ...imported };
    if(amount === "" || amount == null || !Number.isFinite(Number(amount))) delete next.override;
    else next.override = Number(amount);
    setCardStatement(state, ym, id, next);
    return;
  }
  if(!rec.statementsById) rec.statementsById = {};
  if(amount === "" || amount == null || !Number.isFinite(Number(amount))){
    delete rec.statements[account];
    if(id) delete rec.statementsById[id];
  }else{
    rec.statements[account] = Number(amount);
    if(id) rec.statementsById[id] = Number(amount);
  }
}
export function markReviewed(ym, on, today){
  if(!state.monthReviews || typeof state.monthReviews !== "object") state.monthReviews = {};
  var rec = state.monthReviews[ym] || (state.monthReviews[ym] = {});
  if(on){
    const r=monthReview(ym,{today});
    rec.done=today || localDateStr();
    rec.totals={income:r.incomeReceived,spent:r.spent,reserves:r.reserveSpent};
  }else{
    delete rec.done;
    delete rec.totals;
  }
}
