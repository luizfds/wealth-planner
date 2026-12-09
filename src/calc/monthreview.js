import { cardStatementActivity, cardStatementTotal, cardStatementsInMonth, setCardStatement } from "./cardstatement.js";
import { state } from "../state.js";
import { periodsOf, currentStatementCycle, isActiveOn } from "./ledger.js";
import { incomeActuals } from "./received.js";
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
export function monthBounds(ym){
  var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  return { start: ym + "-01", end: ym + "-" + String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0") };
}
export function shiftMonth(ym, n){
  var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) - 1 + n;
  y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
  return y + "-" + String(m + 1).padStart(2, "0");
}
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

export function monthReview(ym, opts){
  opts = opts || {};
  var accountOf = opts.accountOf || function(t){ return t.account || ""; };
  var items = opts.items || claimItems();
  var rec = (state.monthReviews && state.monthReviews[ym]) || {};

  var income = incomeActuals(ym).filter(function(r){ return !r.irregular && r.kind !== "payout"; });
  var incReceived = income.reduce(function(s, r){ return s + r.received; }, 0);
  var incPlanned = income.reduce(function(s, r){ return s + r.planned; }, 0);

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

  var checks = dataHealthChecks({ items: items, today: opts.today }).filter(function(c){ return c.severity !== "info"; });
  return {
    ym: ym, label: monthLabel(ym), done: rec.done || null,
    income: income, incomeReceived: Math.round(incReceived * 100) / 100, incomePlanned: Math.round(incPlanned * 100) / 100,
    missingIncome: income.filter(function(r){ return !r.rows.length; }).length,
    statements: statements, checks: checks,
    ...monthReviewSpending(state, ym, items, opts.categoryOf)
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
    // Budget uses the same mid-month check for whether a line is active.
    if(i.irregular || !isActiveOn(i, ym + "-15")) return;
    var monthly = periodsOf(Number(i.amount) || 0, i.freq).monthly;
    group(i.category || "Uncategorised").planned += monthly;
    plannedSpend += monthly;
  });
  var reserveSpent = 0, spent = 0;
  var reserveRows = [];
  txns.forEach(t => {
    var amount = Number(t.amount) || 0;
    if(reserveIds.has(t.linkedExpenseId)){ reserveSpent += amount; reserveRows.push(t); return; }
    var c = group(categoryOf(t) || "Uncategorised");
    c.actual += amount;
    c.rows.push(t);
    spent += amount;
  });
  var round = n => Math.round(n * 100) / 100;
  var categories = [...groups.values()].map(c => ({ ...c, planned: round(c.planned), actual: round(c.actual) }))
    .filter(c => c.actual || c.planned || c.rows.length).sort((a, b) => (b.actual - b.planned) - (a.actual - a.planned));
  return {
    categories: categories, spent: round(spent), plannedSpend: round(plannedSpend),
    reserveSpent: round(reserveSpent), reserveRows: reserveRows, transactions: txns.length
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
  if(on) rec.done = today || localDateStr(); else delete rec.done;
}
