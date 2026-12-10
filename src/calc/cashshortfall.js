import { accountBalance } from "./accounts.js";
import { accountFor } from "./accountlinks.js";
import { dailyBalance, forecastInputs, supportsDailyForecast } from "./dailyforecast.js";
import { parseImportDate } from "./importparse.js";
import { transferTiming } from "./offsetplanner.js";
import { activePaydayAllocation } from "./payday.js";
import { todayTaxFy } from "./tax.js";
import { addDays } from "./weekrecap.js";
import { daysBetween } from "../lib/calendar.js";

export const SHORTFALL_DAYS = 30;
const round = value => Math.round(value * 100) / 100;
const isoDate = value => typeof value === "string" && parseImportDate(value,"DMY") === value;

export function validShortfallPlan(plan){
  return plan && typeof plan.targetId === "string" && !!plan.targetId && isoDate(plan.breach) &&
    Number.isFinite(plan.amount) && Number.isSafeInteger(Math.round(plan.amount * 100)) && plan.amount > 0 && round(plan.amount) === plan.amount &&
    (plan.status === "dismissed" || (plan.status === "saved" && typeof plan.sourceId === "string" && !!plan.sourceId &&
      plan.sourceId !== plan.targetId && isoDate(plan.due) && isoDate(plan.savedOn) && plan.savedOn <= plan.due && plan.due <= plan.breach));
}

export function pendingShortfallAmount(st, accountId){
  const plan = st.shortfallPlan;
  return plan?.status === "saved" && plan.sourceId === accountId ? plan.amount : 0;
}

function balanceIssue(st, account, today){
  if(!supportsDailyForecast(account)) return "account";
  const balance = accountBalance(account,st);
  if(!Number.isFinite(balance.balance) || !isoDate(balance.date) || balance.date > today || daysBetween(today,balance.date) > 35) return "balance";
  if(account.buffer == null || account.buffer === "" || !Number.isFinite(Number(account.buffer)) || Number(account.buffer) < 0) return "buffer";
  return "";
}

function scheduledMovements(st, account, today, end, accountOf){
  const events = [];
  for(const row of st.transfers || []){
    if(!row.date || row.date <= today || row.date > end || !(Number(row.amount) > 0)) continue;
    const to = accountFor(row,"to",st);
    if(to?.type === "credit") continue; // The card statement and repayment forecast cover this payment.
    if(accountFor(row,"from",st)?.id === account.id) events.push({ date:row.date, amount:-Number(row.amount), what:row.what || "Scheduled transfer", kind:"transfer" });
    if(to?.id === account.id) events.push({ date:row.date, amount:Number(row.amount), what:row.what || "Scheduled transfer", kind:"transfer" });
  }
  for(const row of st.transactions || []){
    if(!row.date || row.date <= today || row.date > end || row.project || accountOf(row) !== account.name || !(Number(row.amount) > 0)) continue;
    events.push({ date:row.date, amount:-Number(row.amount), what:row.what || "Scheduled spending", kind:"spend" });
  }
  return events;
}

// Measure the first stretch below the buffer through the first income that restores it.
// On payday, a debit can arrive before the credit, so check both sides of the deposit.
export function firstCashGap(forecast, today){
  const buffer = Number(forecast.buffer);
  let first = null, low = null, recovery = null;
  for(const point of forecast.points){
    const incoming = point.events.reduce((sum,event) => sum + Math.max(0,event.amount),0);
    const before = round(point.balance - incoming);
    if(before < buffer){
      first ||= point;
      if(!low || before < low.balance) low = { date:point.date, balance:before };
    }
    if(first && point.balance >= buffer){ recovery = point.date; break; }
  }
  if(!first) return null;
  const deadline = first.date > today ? addDays(first.date,-1) : today;
  const costDays = recovery ? Math.max(1,daysBetween(recovery,deadline)) : SHORTFALL_DAYS;
  return { breach:first.date, deadline, amount:round(buffer-low.balance), low, recovery, costDays,
    cause:first.events.filter(event => event.amount < 0).sort((a,b) => a.amount-b.amount)[0]?.what };
}

export function findCashShortfall(st, today, opts = {}){
  const saved = st.shortfallPlan?.status === "saved" ? st.shortfallPlan : null;
  const accounts = (st.accounts || []).filter(account => account.id && supportsDailyForecast(account));
  const target = saved && accounts.find(account => account.id === saved.targetId);
  const issue = saved ? balanceIssue(st,target,today) : "";
  const end = addDays(today,SHORTFALL_DAYS);
  const cache = new Map();
  function inputFor(account){
    if(!cache.has(account.id)){
      const accountOf = opts.accountOf || (row => row.account || "");
      const input = forecastInputs(st,account,today,SHORTFALL_DAYS,{ ...opts, accountOf, commitmentsDueToday:true, usePaySchedules:true });
      input.events.push(...scheduledMovements(st,account,today,end,accountOf));
      cache.set(account.id,input);
    }
    return cache.get(account.id);
  }
  const dismissed = st.shortfallPlan?.status === "dismissed" && st.shortfallPlan;
  const gaps = (saved ? (issue ? [] : [target]) : accounts).flatMap(account => {
    if(balanceIssue(st,account,today)) return [];
    const input = inputFor(account);
    const gap = firstCashGap(dailyBalance({ ...input,today,days:SHORTFALL_DAYS }),today);
    if(!gap || (dismissed?.targetId === account.id && dismissed.breach === gap.breach && dismissed.amount === gap.amount)) return [];
    return [{ ...gap,account }];
  });
  const gap = gaps.sort((a,b) => a.breach.localeCompare(b.breach) || b.amount-a.amount)[0];
  return { gap, saved, target, issue, inputFor };
}

function committedCash(st, source, today){
  const savedPay = activePaydayAllocation(st.paydayPlan,today) && st.paydayPlan.accountId === source.linked.id ? st.paydayPlan.amount : 0;
  const goals = (st.savingsGoals || []).map(goal => goal.contributionFollowup)
    .filter(plan => plan && !plan.doneOn && plan.source === source.id);
  const offsets = Object.values(st.offsetPlanning?.decisions || {}).filter(row => row?.status === "confirmed" && !row.doneOn && row.plan?.source === source.id)
    .flatMap(row => row.plan.allocations || []);
  return [...goals,...offsets].reduce((sum,row) => sum + (Number(row.amount) || 0),savedPay);
}

export function priceCashWithdrawal(source, amount, date, days, taxDelta){
  const hasRate = rate => rate != null && rate !== "" && Number.isFinite(Number(rate));
  if(!source.rateKnown || (source.loan && !hasRate(source.loan.rate) && !source.loan.rateHistory?.some(entry => hasRate(entry?.rate)))){
    return { gross:null, net:null };
  }
  const years = new Map();
  for(let index=0; index<days; index++){
    const day = addDays(date,index);
    const cost = source.cost(amount,day) / 365;
    if(!Number.isFinite(cost)) return { gross:null, net:null };
    const fy = todayTaxFy(day);
    years.set(fy,(years.get(fy) || 0) + cost);
  }
  const gross = [...years.values()].reduce((sum,cost) => sum+cost,0);
  let net = gross;
  for(const [fy,cost] of years){
    if(!cost) continue;
    const tax = taxDelta(fy,new Map([[source,-cost]]));
    if(tax == null) return { gross:round(gross), net:null };
    net += tax;
  }
  return { gross:round(gross), net:round(net) };
}

export function cashShortfallOptions(st, today, detail, sources, taxDelta){
  const { gap, inputFor } = detail;
  const input = inputFor(gap.account);
  const unknown = input.unassignedCards[0] || input.unassignedBills[0];
  if(unknown || input.unpricedPurchaseBills.length) return { choices:[], reason:unknown ? "payer" : "commitment", unknown };
  const candidates = sources.filter(source => source.eligible && supportsDailyForecast(source.linked) && source.linked.id &&
    source.linked.id !== gap.account.id && source.linked.link !== gap.account.link &&
    !(st.savingsGoals || []).some(goal => (goal.accounts || []).includes(source.linked.name)));
  const choices = [];
  let needsBalance = false, needsBuffer = false;
  for(const source of candidates){
    const account = source.linked;
    const issue = balanceIssue(st,account,today);
    if(issue){ needsBalance ||= issue === "balance"; needsBuffer ||= issue === "buffer"; continue; }
    const outgoing = inputFor(account);
    // Protect the source for the whole window without counting predicted deposits or a refund of this transfer.
    const forecast = dailyBalance({ ...outgoing,today,days:SHORTFALL_DAYS,events:outgoing.events.filter(event => event.amount < 0) });
    const timing = transferTiming({ ...forecast,unpricedPurchaseBills:outgoing.unpricedPurchaseBills },gap.amount,Infinity,outgoing.start);
    const reserved = committedCash(st,source,today);
    if(!timing || round(timing.room-reserved) < gap.amount) continue;
    choices.push({ account, ...priceCashWithdrawal(source,gap.amount,gap.deadline,gap.costDays,taxDelta),
      low:round(timing.low.balance-reserved-gap.amount), buffer:Number(account.buffer) });
  }
  const afterTax = choices.length > 0 && choices.every(choice => choice.net != null);
  const beforeTax = !afterTax && choices.length > 0 && choices.every(choice => choice.gross != null);
  choices.sort((a,b) => (afterTax ? a.net-b.net : (a.gross ?? Infinity)-(b.gross ?? Infinity)) || b.low-b.buffer-(a.low-a.buffer));
  return { choices, afterTax, beforeTax, reason:choices.length ? "" : needsBalance ? "balance" : needsBuffer ? "buffer" : candidates.length ? "funds" : "eligible" };
}

export function shortfallReview(detail, comparison, today){
  const { gap,saved,issue } = detail;
  if(!saved) return "";
  if(issue) return issue;
  if(!gap) return "covered";
  if(saved.due < today || saved.due !== gap.deadline || saved.breach !== gap.breach || saved.amount !== gap.amount) return "changed";
  if(!comparison.choices.some(choice => choice.account.id === saved.sourceId)) return "source";
  return "";
}
