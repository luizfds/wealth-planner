import { recordBalanceButtonHtml } from "./recordedbalance.js";
import { state } from "../state.js";
import { upcomingBills } from "../calc/bills.js";
import { latestPay, paydayWindow } from "../calc/payday.js";
import { supportsDailyForecast } from "../calc/dailyforecast.js";
import { currentScenario } from "../calc/engine.js";
import { budgetLineItems, transactionAccount } from "./expenses-lines.js";
import { fmtCurrency0, fmtCurrency2, fmtDate } from "../lib/format.js";
import { escapeAttr as esc } from "../lib/html.js";

const money = n => (n < 0 ? "−" : "") + (Number.isInteger(n) ? fmtCurrency0 : fmtCurrency2).format(Math.abs(n));
const FIX = {
  schedule: ["Check when your next pay is due.", "expenses/income", "Review pay schedule"],
  balance: ["Update the last recorded balance for this account.", "accounts", "Review balance"],
  card: ["Confirm which account pays the credit card.", "expenses/bills", "Review bills"],
  commitment: ["Confirm the outstanding purchase amount.", "properties", "Review purchase"]
};

export function receivingAccounts(accounts){
  return accounts.filter(account => account.id && account.name && supportsDailyForecast(account) &&
    accounts.filter(row => row.name === account.name).length === 1);
}

export function billPayingAccounts(accounts){
  return accounts.filter(account => account.id && account.name &&
    (supportsDailyForecast(account) || account.type === "credit" || account.type === "agent") &&
    accounts.filter(row => row.name === account.name).length === 1);
}

export function todayCashModel(today){
  const receipt = latestPay(state, today);
  if(!receipt){
    const hasPayPlan = state.income.some(row => !row.computed && !row.irregular && Number(row.amount) > 0);
    return { headline:"Check your next payday", detail:"Log your last pay or review your pay schedule.",
      setup:hasPayPlan ? "received" : "", route:"expenses/income", action:hasPayPlan ? "Log last pay" : "Review income", tone:"neutral" };
  }
  const { pay, account, next, suggestedAccount } = receipt;
  const items = budgetLineItems(currentScenario());
  const window = paydayWindow(state, receipt, today, {
    items, accountOf:transactionAccount, committed:0, householdRoom:null
  });
  if(window.issue === "account"){
    const choices = receivingAccounts(state.accounts);
    const date = fmtDate(pay.date);
    return choices.length
      ? { headline:"Confirm where your pay landed", detail:"Choose the receiving account for your " + date + " pay.",
          setup:"account", action:"Confirm receiving account", tone:"neutral", pay, suggestedAccount }
      : { headline:"Set up a receiving account", detail:"Add an everyday, savings or offset account for your pay.",
          route:"accounts", action:"Open Bank accounts", tone:"neutral" };
  }
  if(window.issue === "buffer"){
    return { headline:"Set a cash buffer", detail:"Choose the minimum balance you want to keep in " + account.name + ".",
      setup:"buffer", action:"Set buffer", tone:"neutral", account, pay };
  }
  if(window.issue === "bill"){
    const line = window.lineId && items.find(row => row.id === window.lineId && !row.computed);
    const headline = "Check a bill’s paying account";
    if(!line) return { headline, account, detail:"Review how " + window.label + " is paid.", route:"expenses/bills", action:"Review bills", tone:"neutral" };
    if(!billPayingAccounts(state.accounts).length){
      return { headline, detail:"Add a paying account for " + window.label + ".", route:"accounts", action:"Open Bank accounts", tone:"neutral" };
    }
    return { headline, detail:"Choose the account that pays " + window.label + ".",
      setup:"bill", line, action:"Check paying account", tone:"neutral" };
  }
  if(window.issue){
    const [detail, route, action] = FIX[window.issue];
    return { headline:"Cash forecast needs a check", detail:detail + (window.label ? " " + window.label + "." : ""),
      route, action, account, tone:"neutral" };
  }

  const short = window.shortfall > 0;
  const overdue = upcomingBills(items, state.transactions, today, 0, state).some(bill => bill.days < 0);
  const through = fmtDate(next, { year:next.slice(0,4) !== today.slice(0,4) });
  const detail = account.name + " · through " + through;
  const headline = short ? "Cash could dip below your buffer" : overdue ? "Check overdue payments" : "Covered through payday";
  const rows = [{ label:"Starting balance", value:money(window.opening),
    note:window.opening === window.openingRecorded ? "" : "Includes movements since the last recorded balance" }];
  window.outflowsToLow.forEach(event => rows.push({ label:event.what, value:money(event.amount), note:fmtDate(event.date) }));
  if(window.spendingToLow) rows.push({ label:"Estimated everyday spending", value:money(-window.spendingToLow) });
  const bufferGap = Math.round((window.lowest.balance - window.buffer) * 100) / 100;
  rows.push({ label:"Your account buffer", value:money(window.buffer), reference:bufferGap === 0 });
  if(bufferGap) rows.push({ label:bufferGap < 0 ? "Below your buffer" : "Above your buffer", value:money(Math.abs(bufferGap)), reference:true });
  return { headline, detail, account, through, next, bufferGap, tone:short || overdue ? "warn" : "good",
    figure:{ title:"Cash through payday", value:money(window.lowest.balance), label:"Lowest projected balance · " + fmtDate(window.lowest.date), rows,
      note:"Balance recorded " + fmtDate(window.recordedOn, { year:true }) + ". Forecast through " + through + ", before the scheduled pay lands." +
        (overdue ? " Check overdue bills separately." : "") } };
}

export function focusAccountForecast(){
  const button=document.querySelector('#homeDaily [data-home-card="verdict"] button');
  const details=button?.closest(".outlook-payday");
  if(details) details.open=true;
  button?.scrollIntoView({block:"center"});
  button?.focus({preventScroll:true});
}

export function todayVerdictHtml(today,cash=todayCashModel(today)){
  const tone = cash.tone === "neutral" ? "quiet" : cash.tone;
  const forecastButton = cash.tone === "good" ? "link-btn today-forecast-link" : "btn btn-sm btn-primary";
  const detail = cash.figure ? 'Payday <time datetime="' + esc(cash.next) + '">' + esc(cash.through) +
    '</time> <span aria-hidden="true">·</span> ' + esc(cash.account.name) : esc(cash.detail);
  const below = cash.bufferGap < 0;
  const margin = below ? cash.figure.value + " projected low" : cash.bufferGap === 0 ? "At your buffer" :
    cash.figure ? money(cash.bufferGap) + " above your buffer" : "";
  return '<section class="home-card today-verdict" data-tone="' + tone + '" data-home-card="verdict" aria-labelledby="todayCashTitle">' +
    '<div class="today-verdict-head"><span class="att-icon att-' + tone + '" aria-hidden="true">' +
    (cash.tone === "good" ? "✓" : cash.tone === "warn" ? "!" : "i") + '</span>' +
    '<div>' + (cash.figure ? '' : '<p class="forecast-scope">Cash through payday' + (cash.account ? ' · ' + esc(cash.account.name) : '') + '</p>') +
    '<h2 id="todayCashTitle">' + esc(cash.headline) + '</h2><p class="home-note">' + detail + '</p></div></div>' +
    (cash.figure ? '<div class="today-verdict-forecast"><div class="today-forecast-figure"><dl><dt>' +
      (below ? 'Below your buffer by' : 'Lowest before payday') + '</dt><dd>' + esc(below ? money(-cash.bufferGap) : cash.figure.value) +
      '</dd></dl><p>' + esc(margin) + '</p></div>' +
      '<button type="button" class="' + forecastButton + '" data-payday-forecast aria-haspopup="dialog">View forecast</button></div>' :
      cash.setup ? '<button type="button" class="btn btn-sm btn-primary" data-payday-setup="' + cash.setup + '" aria-haspopup="dialog">' + esc(cash.action) + '</button>' :
      cash.account?.id && cash.route === "accounts"
        ? recordBalanceButtonHtml(cash.account)
        : '<button type="button" class="btn btn-sm btn-primary" data-go="' + esc(cash.route) + '">' + esc(cash.action) + '</button>') +
    '</section>';
}

export function paydayPipReply(question, today){
  if(!/^how is my payday forecast worked out\??$/i.test(question)) return null;
  const cash = todayCashModel(today);
  if(!cash.figure) return { detail:cash.detail };
  return { title:cash.headline, detail:cash.detail + ". " + cash.figure.note,
    rows:[{ label:cash.figure.label, value:cash.figure.value }, ...cash.figure.rows],
    source:{ kind:"cashAccount", id:cash.account.id } };
}
