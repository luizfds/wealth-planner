import { cashDecision } from "./cashdecision.js";
import { parseImportDate } from "./importparse.js";
import { dailyBalance, forecastPaymentIssue } from "./dailyforecast.js";
import { daysBetween } from "../lib/calendar.js";

const round = value => Math.round(value * 100) / 100;
const date = value => typeof value === "string" && parseImportDate(value, "DMY") === value;
export const DECISION_PRIORITIES = ["access", "goal", "growth"];
export const DECISION_HORIZONS = [1, 3, 5];
export const INVESTMENT_EXAMPLES = [-15, 0, 8];

export function allocationDecision({ amount, today, minimum, reserve, source, sourceRoom, goal, mortgage, offset, priority, years }){
  if(!source || !Number.isFinite(amount) || amount <= 0 || amount > source.balance || !Number.isSafeInteger(Math.round(amount * 100))) return null;
  const validForecast = Number.isFinite(minimum) && Number.isFinite(reserve);
  const cash = validForecast ? minimum : null;
  const cost = howMuch => source.rateKnown ? round(source.cost(howMuch, today)) : null;
  /** @type {Array<ReturnType<typeof cashDecision>[number] & { moved?:number, ready:boolean, cashCost:?number, outcomes?:Array<{rate:number,value:number}> }> } */
  const rows = cashDecision({ amount, today, minimum:cash, reserve, goal, mortgage, offset }).map(row => {
    const moved = row.offset?.allocations.reduce((sum, allocation) => sum + allocation.amount, 0) || row.amount || 0;
    return { ...row, moved:round(moved), ready:row.kind === "reserve" ||
      (Number.isFinite(sourceRoom) && moved <= sourceRoom && row.reserveGap === 0),
      cashCost:row.kind === "goal" || row.kind === "debt" ? cost(moved) : null };
  });
  const investedCash = cash == null ? null : round(cash - amount);
  const reserveGap = investedCash == null ? null : round(Math.max(0, reserve - investedCash));
  rows.push({ kind:"invest", cash:investedCash, reserveGap, amount, ready:Number.isFinite(sourceRoom) &&
    amount <= sourceRoom && reserveGap === 0, cashCost:cost(amount),
    outcomes:INVESTMENT_EXAMPLES.map(rate => ({ rate, value:round(amount * (1 + rate / 100)) })) });

  const ready = kind => rows.find(row => row.kind === kind && row.ready);
  let recommendation = "reserve";
  let reason = "Keeping the money accessible gives you room to change plans.";
  if(!validForecast || !Number.isFinite(sourceRoom)){
    reason = "Start by confirming the balances, buffer and upcoming commitments. That will make the options easier to compare.";
  }else if(priority === "goal" && ready("goal")?.goalDate &&
      (!ready("goal").originalDate || ready("goal").goalDate < ready("goal").originalDate)){
    recommendation = "goal";
    reason = "Funding the chosen goal brings its estimated date forward while keeping the modeled cash reserve intact.";
  }else if(priority === "growth" && years === 5 && ready("invest")){
    recommendation = "invest";
    reason = "With a five-year-plus horizon and room in cash, investing fits the growth priority if you can accept losses along the way.";
  }else if(ready("offset")?.offset.net > 0){
    recommendation = "offset";
    reason = "The offset keeps the funds accessible and has a positive estimated benefit after tax versus leaving them where they are.";
  }
  return { amount, rows, recommendation, reason };
}

export function fundingOption(input, account, pending, purchaseId, today, days = 90){
  if(!pending.length || input.start == null || !Number.isFinite(Number(account.buffer)) || account.buffer == null || account.buffer === "") return null;
  // Compare the outstanding payments once. Future transactions already recorded against
  // the purchase keep their original accounts and dates.
  const existing = input.events.filter(event => event.eventId !== purchaseId || event.transactionId);
  const proposed = pending.map(event => ({ ...event, date:event.date < today ? today : event.date, includeToday:true }));
  const forecast = events => dailyBalance({ ...input, today, days, events });
  const baseline = forecast(existing), withPurchase = forecast([...existing, ...proposed]);
  const ready = !forecastPaymentIssue(input) && !withPurchase.below;
  return { kind:"funding", accountId:account.id, cash:withPurchase.lowest.balance, low:withPurchase.lowest,
    baseline:baseline.lowest, reserveGap:round(Math.max(0, Number(account.buffer) - withPurchase.lowest.balance)), ready };
}

export function fundingCost(source, pending, today, end){
  if(!source.rateKnown) return null;
  let cumulative = 0, cost = 0;
  for(const event of pending.slice().sort((a,b) => a.date.localeCompare(b.date))){
    const day = event.date < today ? today : event.date;
    const amount = -event.amount;
    const incremental = source.cost(cumulative + amount, day) - source.cost(cumulative, day);
    cost += incremental * Math.max(0, daysBetween(end, day)) / 365;
    cumulative += amount;
  }
  return round(cost);
}

export function moneyDecisionQuestion(question){
  const text = question.trim();
  if(!/^(?:where|what|how|should|can|could|help|compare)\b/i.test(text)) return null;
  if(!/\b(?:spare cash|extra cash|this money|spare money|offset|invest|savings goal)\b/i.test(text)) return null;
  if(!/\b(?:go|do with|put|allocate|invest|leave|keep|move|spare cash)\b/i.test(text)) return null;
  const amount = /\$((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\d,.]\d)/.exec(text);
  const value = Number(amount?.[1].replaceAll(",", ""));
  return { amount:Number.isFinite(value) && value > 0 ? value : "" };
}

export function decisionSnapshot(row, amount){
  return { cash:row.cash ?? null, gap:row.reserveGap ?? null, ready:row.ready, goalDate:row.goalDate || "",
    benefit:row.offset?.net ?? row.interest ?? row.cashCost ?? null, amount };
}

export function decisionReview(saved, next, today){
  if(!next || !next.ready) return "The saved option needs a fresh comparison.";
  if(saved.snapshot.goalDate !== next.goalDate) return "The estimated goal date changed.";
  const changed = (before, after, limit) => before == null || after == null ? before !== after : Math.abs(after - before) >= limit;
  if(changed(saved.snapshot.cash, next.cash, 500) || changed(saved.snapshot.gap, next.gap, 100))
    return "The cash forecast changed since you saved this.";
  if(changed(saved.snapshot.amount, next.amount, .01)) return saved.choice==="Reduced hours"?"Your estimated monthly pay reduction changed.":"The amount left to pay changed.";
  if(changed(saved.snapshot.benefit, next.benefit, 100)) return "The estimated cost or benefit changed.";
  if(saved.reviewOn <= today) return "Your review date is here.";
  return "";
}

export function savedMoneyDecisions(value){
  if(!Array.isArray(value)) return [];
  const seen = new Set();
  return value.filter(row => {
    if(!row || typeof row.id !== "string" || !row.id || seen.has(row.id) ||
      !date(row.savedOn) || !date(row.reviewOn) || row.reviewOn < row.savedOn ||
      !row.snapshot || !Number.isFinite(row.snapshot.amount) || !(row.snapshot.amount > 0) ||
      !["cash","funding","simulation"].includes(row.mode) || typeof row.choice !== "string" || !row.choice) return false;
    const draft = row.draft;
    if(row.mode==="simulation"){
      if(!draft || !["all","plan","ordered"].includes(draft.scope) || !["Now","Half now","In 3 months","Reduced hours"].includes(row.choice) ||
        ![draft.cost,draft.salary,draft.cut,draft.rate].every(n=>Number.isFinite(n) && n>=0) || draft.cut>100 || draft.rate>100) return false;
      if(draft.payId!=null && (typeof draft.payId!=="string" || !draft.payId || !draft.cut)) return false;
      if(row.choice==="Reduced hours" ? draft.cost!==0 || (!draft.salary && !draft.payId) || !draft.cut : !draft.cost) return false;
      seen.add(row.id);
      return true;
    }
    if(!draft || (row.mode === "funding" ? typeof draft.purchaseId !== "string" : !DECISION_PRIORITIES.includes(draft.priority) ||
      !DECISION_HORIZONS.includes(draft.years) || typeof draft.sourceId !== "string" || !Number.isFinite(draft.amount) || !(draft.amount > 0))) return false;
    seen.add(row.id);
    return true;
  });
}

// Snapshot only totals for the scheduled items. A later refund reduces net paid.
export function fundingProgress(record,transactions,today){
  const base=record.fundingBaseline;
  if(record.mode!=="funding" || !Array.isArray(base?.itemIds) || !Number.isFinite(base.paid)) return null;
  const paid=netForItems(transactions,record.draft.purchaseId,base.itemIds,today);
  const change=round(paid-base.paid);
  return {change,difference:round(change-record.snapshot.amount)};
}

export function netForItems(transactions,project,itemIds,today){
  const ids=new Set(itemIds);
  const payments=transactions.filter(t=>t.project===project && ids.has(t.eventItemId) && t.date && t.date<=today);
  const originals=new Set(payments.filter(t=>t.amount>0 && t.id).map(t=>t.id));
  const included=new Set(payments);
  for(const t of transactions){
    if(t.amount<0 && t.date && t.date<=today && originals.has(t.refundOf)) included.add(t);
  }
  return [...included].reduce((total,t)=>total+Math.round(Number(t.amount)*100),0)/100;
}
