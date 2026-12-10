import { accountBalance } from "./accounts.js";
import { dailyBalance, forecastInputs, supportsDailyForecast } from "./dailyforecast.js";
import { transferTiming } from "./offsetplanner.js";
import { parseImportDate } from "./importparse.js";
import { daysBetween } from "../lib/calendar.js";
import { addDays } from "./weekrecap.js";

export const PURCHASE_CHECK_DAYS = 90;
const round = value => Math.round(value * 100) / 100;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const SINGLE_DATE = /(?:^|\s+)(?:(this|next|on)\s+)?(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2})$/i;

export function purchaseCheckQuestion(question, today){
  const text = question.trim().replace(/[?!.]+$/, "");
  const match = /^can (?:i|we) (afford(?: to (?:spend|pay))?|spend|pay)\s+\$?\s*([\d,.]+)(?:\s+dollars?)?(?:\s+(.*))?$/i.exec(text);
  if(!match || !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(match[2])) return null;
  const rest = match[3] || "";
  const dateText = SINGLE_DATE.exec(rest);
  if(!dateText && (!/^afford/i.test(match[1]) || /\b(?:weekend|this week|next week|this month|next month)\b/i.test(rest))) return null;
  const amount = Number(match[2].replaceAll(",", ""));
  if(!(amount > 0) || !Number.isSafeInteger(Math.round(amount * 100))) return null;
  const word = dateText?.[2].toLowerCase();
  let date = today;
  if(word === "tomorrow") date = addDays(today, 1);
  if(WEEKDAYS.includes(word)){
    const day = new Date(today + "T00:00:00Z").getUTCDay();
    const until = (WEEKDAYS.indexOf(word) + 7 - day) % 7;
    date = addDays(today, dateText[1]?.toLowerCase() === "next" && !until ? 7 : until);
  }
  if(word?.includes("-")) date = parseImportDate(word, "DMY") || "";
  const name = (dateText ? rest.slice(0, dateText.index) : rest).replace(/^(?:on|for)\s+/i, "").replace(/\s+by$/i, "").trim().slice(0, 80);
  return { name, amount, date };
}

export function validPurchaseCheck(draft, today){
  return draft && draft.date && parseImportDate(draft.date, "DMY") === draft.date && draft.date >= today &&
    daysBetween(draft.date, today) <= PURCHASE_CHECK_DAYS && Number.isFinite(draft.amount) && draft.amount > 0 &&
    Number.isSafeInteger(Math.round(draft.amount * 100)) && round(draft.amount) === draft.amount;
}

export function purchaseProject(draft, id){
  const name = draft.name.trim() || "Planned purchase";
  return { id, name, kind:"Other", month:draft.date.slice(0, 7), budget:draft.amount,
    items:[{ id:id + "-expense", name, budget:draft.amount, paymentDate:draft.date, paymentAccountId:draft.accountId }] };
}

export function purchaseCheck(st, draft, today, opts){
  if(!validPurchaseCheck(draft, today)) return { issue:"input" };
  const account = (st.accounts || []).find(row => row.id === draft.accountId);
  if(!supportsDailyForecast(account)) return { issue:"account" };
  const balance = accountBalance(account, st);
  if(balance.balance == null || !balance.date || balance.date > today || daysBetween(today, balance.date) > 35) return { issue:"balance" };
  if(account.buffer == null || account.buffer === "" || !Number.isFinite(Number(account.buffer)) || Number(account.buffer) < 0) return { issue:"buffer" };

  const input = forecastInputs(st, account, today, PURCHASE_CHECK_DAYS, { ...opts, commitmentsDueToday:true });
  if(input.unassignedCards.length) return { issue:"payment", label:input.unassignedCards[0] };
  if(input.unassignedBills.length) return { issue:"payment", label:input.unassignedBills[0] };
  if(input.unpricedPurchaseBills.length) return { issue:"commitment" };
  const forecast = events => dailyBalance({ ...input, today, days:PURCHASE_CHECK_DAYS, events });
  const original = forecast(input.events);
  const timingFor = view => transferTiming({ ...view, points:view.points.filter(point => point.date >= draft.date) },
    draft.amount, Infinity, draft.date === today ? input.start : Infinity);
  const timing = timingFor(original);
  const low = { date:timing.low.date, balance:round(timing.low.balance - draft.amount) };
  const fits = draft.amount <= timing.room;
  const first = fits ? draft.date : timing.first;
  const expectedPay = input.events.some(event => event.kind === "pay");
  const withoutPay = expectedPay && first ? timingFor(forecast(input.events.filter(event => event.amount <= 0))) : null;
  return { account, low, buffer:Number(account.buffer), room:timing.room, fits, first,
    earlyLow:original.points.find(point => point.date < draft.date && point.balance < Number(account.buffer)),
    dependsOnPay:!!(withoutPay && (!withoutPay.first || withoutPay.first > first)),
    laterBill:timing.debit, fullLow:Math.min(original.lowest.balance, low.balance) };
}
