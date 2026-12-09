import { loanBalance, loanRateOn } from "./property.js";
import { daysBetween } from "../lib/calendar.js";
import { todayTaxFy } from "./tax.js";
import { billLineStatus } from "./bills.js";
import { periodsOf } from "./ledger.js";

const cents = n => Math.round(n * 100) / 100;
const annual = (amount, rate) => amount * rate / 36500;

// The app stores combined offset balances on the linked loan. Use that balance once.
export function offsetRoom(loan, fraction, date){
  return fraction > 0 ? Math.max(0, loanBalance(loan, date) / fraction - (Number(loan.offsetBalance) || 0)) : 0;
}

export function priceOffsetAllocations({ source, allocations, start, end, taxDelta, countFullAllocation = false }){
  const days = daysBetween(end, start);
  const years = new Map();
  let avoided = 0, forgone = 0;
  for(let i = 0; i < days; i++){
    const day = new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10);
    const active = allocations.filter(row => !row.target.start || row.target.start <= day);
    if(!active.length) continue;
    const fy = todayTaxFy(day);
    if(!years.has(fy)) years.set(fy, new Map());
    const deltas = years.get(fy);
    let moved = 0;
    for(const { target, amount: value } of active){
      const allocated = Math.min(value, offsetRoom(target.loan, target.fraction, day));
      const saving = annual(allocated * target.fraction, loanRateOn(target.loan, day));
      avoided += saving;
      moved += countFullAllocation ? value : allocated;
      deltas.set(target, (deltas.get(target) || 0) + saving);
    }
    if(moved > 0){
      const lost = source.cost(moved, day) / 365;
      forgone += lost;
      deltas.set(source, (deltas.get(source) || 0) - lost);
    }
  }
  let tax = 0;
  for(const [fy, deltas] of years){
    const change = taxDelta(fy, deltas);
    if(change == null){ tax = null; break; }
    tax += change;
  }
  return { allocations, avoided: cents(avoided), forgone: cents(forgone),
    tax: tax == null ? null : cents(tax), net: tax == null ? null : cents(avoided - forgone - tax) };
}

export function compareOffsets({ source, targets, amount, start, end, taxDelta }){
  const days = daysBetween(end, start);
  if(!(days > 0 && days <= 366) || !source || !(amount > 0 && amount <= source.balance)) return [];
  const eligible = targets.filter(t => t.id !== source.id && (!t.start || t.start < end))
    .map(t => ({ ...t, room: offsetRoom(t.loan, t.fraction, t.start > start ? t.start : start) }))
    .filter(t => t.room >= 0.01);
  const price = allocations => priceOffsetAllocations({ source, allocations, start, end, taxDelta });
  const baseline = price([]);
  const singles = eligible.map(target => price([{ target, amount: Math.min(amount, Math.floor(target.room * 100) / 100) }]));
  const ranked = singles.slice().sort((a, b) => (b.net ?? b.avoided - b.forgone) - (a.net ?? a.avoided - a.forgone));
  const splits = ranked.flatMap(first => {
    let remaining = amount;
    const order = [first, ...ranked.filter(row => row !== first)];
    const allocations = [];
    for(const row of order){
      const value = cents(Math.min(remaining, row.allocations[0].amount));
      if(value > 0) allocations.push({ target: row.allocations[0].target, amount: value });
      remaining = cents(remaining - value);
    }
    return allocations.length > 1 ? [price(allocations)] : [];
  });
  const complete = singles.every(row => row.net != null) && splits.every(row => row.net != null);
  const best = complete ? [...singles, ...splits].sort((a, b) => b.net - a.net)[0] : null;
  return Object.assign([baseline, ...singles, ...(best?.allocations.length > 1 ? [best] : splits.slice(0, 1))], { best: best?.net > 0 ? best : null, complete });
}

export function billIncreases(items, transactions, today){
  const posted = transactions.filter(t => t.date <= today && Number(t.amount) > 0 && !t.splitGroup && !t.transferId);
  return items.flatMap(item => {
    if(item.computed || item.irregular || billLineStatus(item, posted, today) !== "bill") return [];
    const charges = posted.filter(t => t.linkedExpenseId === item.id)
      .sort((a, b) => b.date.localeCompare(a.date));
    const [latest, previous, earlier] = charges;
    const cadence = periodsOf(1, item.freq).yearly;
    if(!latest || !previous || !(cadence > 0) || !(latest.amount - previous.amount >= 1)) return [];
    const gap = daysBetween(latest.date, previous.date);
    const comparable = n => n >= 365 / cadence * 0.7 && n <= 365 / cadence * 1.3;
    if(!comparable(gap)) return [];
    if(item.billKind !== "bill" && (!earlier || !comparable(daysBetween(previous.date, earlier.date)) ||
      Math.abs(Number(previous.amount) - Number(earlier.amount)) > 0.01)) return [];
    return [{ id: "bill:" + item.id + ":" + latest.date, title: item.what + " went up",
      detail: { latest, previous, annual: cents((latest.amount - previous.amount) * cadence) } }];
  });
}

// The transfer stays out of the source account from the chosen date onwards.
export function transferTiming(forecast, requested, householdRoom, currentBalance = Infinity){
  if(!forecast?.points?.length || forecast.unpricedPurchaseBills?.length || householdRoom == null) return null;
  const buffer = Math.max(0, Number(forecast.buffer) || 0);
  let low = forecast.points.at(-1), first = null;
  for(let i = forecast.points.length - 1; i >= 0; i--){
    const point = forecast.points[i];
    if(point.balance <= low.balance) low = point;
    if(requested > 0 && requested <= householdRoom && low.balance - buffer >= requested && (i > 0 || currentBalance - buffer >= requested)) first = point.date;
  }
  const accountRoom = low.balance - buffer;
  const balanceRoom = currentBalance - buffer;
  const room = Math.min(householdRoom, accountRoom, balanceRoom);
  const limit = householdRoom < Math.min(accountRoom, balanceRoom) ? "reserve" :
    balanceRoom < accountRoom ? "balance" : "account";
  const debit = low.events.filter(e => e.amount < 0).sort((a,b) => a.amount - b.amount)[0];
  return { room: Math.max(0, cents(room)), low, buffer, first, limit, debit: debit?.what };
}
