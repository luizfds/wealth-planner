import { forecastInputs, dailyBalance, payEvents, supportsDailyForecast } from "./dailyforecast.js";
import { accountBalance } from "./accounts.js";
import { isActiveOn, nextPayDate } from "./ledger.js";
import { daysBetween } from "../lib/calendar.js";
import { dueAutoPays } from "./autopay.js";
import { addDays } from "./weekrecap.js";

const round = value => Math.round(value * 100) / 100;
const regularlyPaid = line => !line.irregular && ["Weekly", "Fortnightly", "Monthly"].includes(line.freq);

export function latestPay(st, today){
  const recent = addDays(today, -35);
  const lines = (st.income || []).filter(line => regularlyPaid(line) && isActiveOn(line, today) && !line.computed);
  const pay = (st.incomeLog || []).filter(row => row.id && row.date >= recent && row.date <= today &&
    /^(net|income):.+/.test(row.target || "") && Number(row.amount) > 0)
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.id).localeCompare(String(a.id)))
    .find(row => lines.some(line => row.target === (line.incomeType === "Gross" ? "net:" + line.person : "income:" + line.id)));
  if(!pay) return null;
  const account = (st.accounts || []).find(row => row.name === pay.account);
  const lineSchedule = lines.filter(line => pay.target === (line.incomeType === "Gross" ? "net:" + line.person : "income:" + line.id));
  const plannedName = lineSchedule[0]?.account;
  const suggestedAccount = plannedName && lineSchedule.every(line => line.account === plannedName)
    ? (st.accounts || []).find(row => row.name === plannedName) : null;
  const line = lineSchedule.length === 1 ? lineSchedule[0] : null;
  // A payment arriving a day or two early can be for the scheduled occurrence ahead.
  const occurrence = nextPayDate(line, st.transactions, addDays(pay.date, -2));
  const arrivesEarly = occurrence > pay.date && daysBetween(occurrence, pay.date) <= 2;
  const scheduled = nextPayDate(line, st.transactions, addDays(arrivesEarly ? occurrence : pay.date, 1));
  const observed = scheduled ? null : payEvents((st.incomeLog || []).filter(row => row.target === pay.target),
    pay.account, pay.date, addDays(pay.date, 35)).map(row => row.date).sort()[0];
  const next = scheduled || observed;
  const receipt = { pay, account, next, suggestedAccount };
  if(next && next <= today) return null;
  return receipt;
}

export function paydayWindow(st, receipt, today, opts){
  const { pay, account, next } = receipt;
  if(!supportsDailyForecast(account)) return { issue:"account" };
  if(!next) return { issue:"schedule" };
  const balance = accountBalance(account, st);
  if(balance.balance == null || !balance.date || balance.date > today || daysBetween(today, balance.date) > 35) return { issue:"balance" };
  if(account.buffer == null || account.buffer === "" || !Number.isFinite(Number(account.buffer)) || Number(account.buffer) < 0) return { issue:"buffer" };
  const days = daysBetween(next, today);
  const forecast = forecastInputs(st, account, today, days, { ...opts, commitmentsDueToday:true });
  if(forecast.unassignedCards.length) return { issue:"card", label:forecast.unassignedCards[0] };
  if(forecast.unassignedBills.length) return { issue:"bill", label:forecast.unassignedBills[0], lineId:forecast.firstUnassignedBillId };
  if(forecast.unpricedPurchaseBills.length) return { issue:"commitment" };
  // Protect bills on payday too. The next expected deposit can arrive after a debit.
  const pendingTransfers = dueAutoPays(st, today).filter(payment => payment.from === account.name &&
    st.accounts.some(row => row.name === payment.to && row.type !== "credit"));
  const bills = forecast.events.filter(event => event.amount < 0 && event.date <= next).concat(
    pendingTransfers.map(payment => ({ date:today, what:payment.what, amount:-payment.amount, includeToday:true })));

  const total = round(bills.reduce((sum, event) => sum - event.amount, 0));
  const { lowest, points } = dailyBalance({ ...forecast, today, days, events:bills });
  const toLow = points.filter(point => point.date <= lowest.date);
  const accountRoom = Math.max(0, Math.min(forecast.start, lowest.balance - Number(account.buffer)));
  const available = opts.householdRoom == null ? null :
    round(Math.max(0, Math.min(Number(pay.amount), accountRoom - opts.committed, opts.householdRoom - opts.committed)));
  return { bills, total, lowest, available, shortfall:round(Math.max(0, Number(account.buffer) - lowest.balance)),
    daily:forecast.spendDaily, buffer:Number(account.buffer), opening:forecast.start, recordedOn:balance.date,
    openingRecorded:balance.balance, outflowsToLow:toLow.flatMap(point => point.events),
    spendingToLow:round(forecast.spendDaily * (toLow.length - 1)),
    limitedByReserve:opts.householdRoom != null && opts.householdRoom < Math.min(Number(pay.amount), accountRoom),
    committed:opts.committed };
}

export function activePaydayAllocation(plan, today){
  return plan?.status === "saved" && plan.kind !== "cash" && plan.amount > 0 && plan.next > today;
}

export function validPaydayPlan(plan){
  if(!plan || typeof plan.payId !== "string" || !plan.payId || !["saved", "later", "done"].includes(plan.status)) return false;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(plan.savedOn || "")) return false;
  if(plan.status === "later") return true;
  return /^\d{4}-\d{2}-\d{2}$/.test(plan.next || "") && ["cash", "goal", "offset"].includes(plan.kind) && typeof plan.target === "string" &&
    typeof plan.accountId === "string" && Number.isFinite(plan.amount) && plan.amount >= 0 &&
    Number.isFinite(plan.bills) && plan.bills >= 0;
}
