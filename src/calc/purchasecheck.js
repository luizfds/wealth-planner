import { dailyBalance, forecastInputs, supportsDailyForecast, forecastBalanceStatus, forecastPaymentIssue, hasForecastBuffer } from "./dailyforecast.js";
import { transferTiming } from "./offsetplanner.js";
import { parseImportDate } from "./importparse.js";
import { daysBetween } from "../lib/calendar.js";
import { addDays } from "./weekrecap.js";
import { eventPaymentSchedule } from "./liquidity.js";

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

function validDate(date, today){
  return date && parseImportDate(date, "DMY") === date && date >= today &&
    daysBetween(date, today) <= PURCHASE_CHECK_DAYS;
}

function validAmount(amount){
  return Number.isFinite(amount) && amount > 0 && Number.isSafeInteger(Math.round(amount * 100)) && round(amount) === amount;
}

export function validPurchaseCheck(draft, today){
  return draft && validDate(draft.date, today) && validAmount(draft.amount);
}

export function purchaseProject(draft, id){
  const name = draft.name.trim() || "Planned purchase";
  return { id, name, kind:"Other", month:draft.date.slice(0, 7), budget:draft.amount,
    items:[{ id:id + "-expense", name, budget:draft.amount, paymentDate:draft.date, paymentAccountId:draft.accountId }] };
}

function purchaseInputs(st, accountId, today, opts){
  const account = (st.accounts || []).find(row => row.id === accountId);
  if(!supportsDailyForecast(account)) return { issue:"account" };
  if(forecastBalanceStatus(st,account,today) !== "current") return { issue:"balance", account };
  if(!hasForecastBuffer(account)) return { issue:"buffer", account };

  const input = forecastInputs(st, account, today, PURCHASE_CHECK_DAYS, { ...opts, commitmentsDueToday:true });
  const payment = forecastPaymentIssue(input);
  if(payment) return { issue:payment.issue === "commitment" ? "commitment" : "payment", label:payment.label };
  return { account, input };
}

export function purchaseCheck(st, draft, today, opts){
  if(!validPurchaseCheck(draft, today)) return { issue:"input" };
  const setup = purchaseInputs(st, draft.accountId, today, opts);
  if(setup.issue) return setup;
  const { account, input } = setup;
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


export const SPLIT_PURCHASE_KIND = "Scheduled purchase";

export function splitPurchaseQuestion(question){
  if(!/^(?:(?:can|could|would) (?:i|we)|check|compare|plan|schedule|help me)\b/i.test(question.trim()) ||
    !/\bdeposit\b/i.test(question) || !/\b(balance|rest|remainder|before delivery)\b/i.test(question)) return null;
  const percent = /\b(\d{1,2}(?:\.\d{1,2})?)\s*%\s*(?:as (?:a |the ))?deposit\b/i.exec(question);
  const total = /(?:total(?: price| cost)?(?: is| of)?[: ]+\$([\d,.]+)|\$([\d,.]+)\s*(?:in )?total\b)/i.exec(question);
  const amount = Number((total?.[1] || total?.[2] || "").replaceAll(",", "").replace(/\.$/, ""));
  return { percent:percent && Number(percent[1]) > 0 ? Number(percent[1]) : "", amount:validAmount(amount) ? amount : "" };
}

export function splitPurchaseProject(draft, id, today){
  const { amount, percent, depositDate, balanceDate, accountId } = draft;
  if(!validAmount(amount) || !Number.isFinite(percent) || percent <= 0 || percent >= 100 ||
    !validDate(depositDate, today) || !validDate(balanceDate, today) || balanceDate < depositDate) return null;
  const cents = Math.round(amount * 100);
  const deposit = Math.round(cents * percent / 100);
  if(deposit <= 0 || deposit >= cents) return null;
  const name = draft.name.trim() || "Planned purchase";
  return { id, name, kind:SPLIT_PURCHASE_KIND, month:depositDate.slice(0, 7), budget:amount,
    items:[
      { id:id + "-deposit", name:"Deposit", budget:deposit / 100, paymentDate:depositDate, paymentAccountId:accountId },
      { id:id + "-balance", name:"Balance", budget:(cents - deposit) / 100, paymentDate:balanceDate, paymentAccountId:accountId }
    ] };
}

export function checkSplitPurchase(st, project, today, opts){
  if(!project) return { issue:"input" };
  const setup = purchaseInputs(st, project.items[0].paymentAccountId, today, opts);
  if(setup.issue) return setup;
  const { account, input } = setup;
  const existing = input.events;
  const proposed = eventPaymentSchedule(st, project, today).dated.map(event => ({ ...event, includeToday:true }));
  const forecast = events => dailyBalance({ ...input, today, days:PURCHASE_CHECK_DAYS, events });
  const baseline = forecast(existing);
  const withPurchase = forecast(existing.concat(proposed));
  const buffer = Number(account.buffer);
  const fits = withPurchase.lowest.balance >= buffer;
  const dependsOnPay = fits && existing.some(event => event.kind === "pay") &&
    forecast(existing.filter(event => event.kind !== "pay").concat(proposed)).lowest.balance < buffer;
  const beforeLow = baseline.points.find(point => point.date === withPurchase.lowest.date).balance;
  const addedShortfall = round(Math.max(0, buffer - withPurchase.lowest.balance) - Math.max(0, buffer - beforeLow));
  return { account, buffer, fits, baseline:baseline.lowest, baselineBelow:baseline.below, addedShortfall, low:withPurchase.lowest, below:withPurchase.below,
    shortfall:round(Math.max(0, buffer - withPurchase.lowest.balance)), dependsOnPay, daily:input.spendDaily,
    payments:project.items.map(item => ({ name:item.name, amount:item.budget, date:item.paymentDate,
      closing:withPurchase.points.find(point => point.date === item.paymentDate).balance })),
    drivers:withPurchase.points.find(point => point.date === withPurchase.lowest.date).events
      .filter(event => event.amount < 0).sort((a,b) => a.amount - b.amount).slice(0, 3).map(event => event.what) };
}

export function upcomingSplitPayment(st, today){
  const through = addDays(today, 7);
  const earliest = (st.projects || []).filter(project => project.kind === SPLIT_PURCHASE_KIND && !project.archived)
    .flatMap(project => eventPaymentSchedule(st, project, today).dated
      .filter(event => event.date <= through)
      .map(event => ({ ...event, project })))
    .sort((a,b) => a.date.localeCompare(b.date));
  return earliest[0] || null;
}
