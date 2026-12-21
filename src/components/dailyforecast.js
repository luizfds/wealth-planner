// ---------------- Balance forecast by the day (v3.180.0, item 206) ----------------
//
// An everyday account's next 90 days (calc/dailyforecast.js): on its detail page, the line, the
// lowest point, the buffer the person sets, and what lands when; on Home, a card when an account is
// heading under its buffer.

import { recordBalanceButtonHtml } from "./recordedbalance.js";
import { state } from "../state.js";
import { accountForecast, forecastWarnings, forecastBalanceStatus } from "../calc/dailyforecast.js";
import { cashSourceLinkHtml } from "./dashboard.js";
import { budgetLineItems, transactionAccount } from "./expenses-lines.js";
import { fmtCurrency0, fmtCurrency2, localDateStr, fmtDate } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { renderLineChart, dateAxisFormat } from "../lib/charts.js";

function money(n){ return (n < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(Number(n) || 0)); }
function preciseMoney(n){
  return (n < 0 ? "−" : "") + (Number.isInteger(n) ? fmtCurrency0 : fmtCurrency2).format(Math.abs(n));
}
// The low-balance forecast reads the whole budget, not just the shared lines: home-block
// rent and investment-property lines are money out of the account too, and the shortfall card
// on the same page already counts them (T-1). Built per call — the lines change with edits.
function fullOpts(){ return { accountOf: transactionAccount, items: budgetLineItems() }; }

export function balanceForecastHtml(account, today){
  today = today || localDateStr();
  var f = accountForecast(state, account, today, 90, fullOpts());
  const balanceStatus = forecastBalanceStatus(state, account, today);
  const scope = '<p class="forecast-scope">' + escapeAttr(account.name) + ' · daily forecast · next 90 days</p>';
  if(!f) return scope + '<p class="ledger-note">Record a balance to start this forecast.</p>' + recordBalanceButtonHtml(account);
  const payment = f.paymentIssue;
  const coverage = balanceStatus !== "current" || payment ? '<div class="forecast-coverage"><strong>Partial forecast</strong>' +
    (balanceStatus !== "current" ? '<p>Update the recorded balance to check this estimate.</p>' + recordBalanceButtonHtml(account) : '') +
    (payment ? payment.issue === "commitment"
      ? '<p>A property payment amount is pending.</p><button type="button" class="link-btn" data-go="properties">Review property payments</button>'
      : '<p>Confirm the paying account for ' + escapeAttr(payment.label || "an upcoming payment") +
        '.</p><button type="button" class="link-btn" data-go="expenses/bills">Review paying accounts</button>' : '') + '</div>' : "";
  var buf = account.buffer != null && account.buffer !== "" ? Number(account.buffer) : null;
  var head = f.below
    ? '<p class="fc-warn">' + (f.below.date === today ? 'Under your ' + money(buf) + ' buffer <b>' + (f.points[0].events.length ? 'today' : 'now') + '</b>' : 'Heading under your ' + money(buf) + ' buffer on <b>' + escapeAttr(fmtDate(f.below.date)) + '</b>') + ' — lowest <b>' + money(f.lowest.balance) + '</b> on ' + escapeAttr(fmtDate(f.lowest.date)) + '.</p>'
    : '<p class="fc-line">Lowest in the next 90 days: <b>' + money(f.lowest.balance) + '</b> on ' + escapeAttr(fmtDate(f.lowest.date)) + (buf != null ? ', above your ' + money(buf) + ' buffer' : '') + '. In 90 days: ' + money(f.end) + '.</p>';
  var upcoming = [];
  f.points.forEach(function(p){ p.events.forEach(function(e){ upcoming.push(e); }); });
  var list = upcoming.filter((entry, index) => index < 12 || entry.kind === "event" || entry.kind === "settlement" || entry.kind === "purchase-bill")
    .concat(f.unpricedPurchaseBills).sort((a, b) => a.date.localeCompare(b.date)).map(function(e){
    const label = e.kind === "pay" ? (e.what && !/^net:/.test(e.what) ? (/^pay\b/i.test(e.what) ? e.what : "Pay — " + e.what) : "Pay") : e.what;
    const pending = e.kind === "purchase-bill" && e.pending && !e.amount;
    return '<li><span>' + escapeAttr(fmtDate(e.date)) + '</span><span class="fc-what">' + cashSourceLinkHtml(e, label) + '</span><b class="' +
      (!pending && e.amount >= 0 ? "up" : "") + '">' + (pending ? "Amount pending" : (e.amount >= 0 ? "+" : "") + money(e.amount)) + '</b></li>';
  }).join("");
  return scope + coverage + head + '<div class="dt-chart" id="acctForecastChart"></div>' +
    '<label class="fc-buffer">Warn me below <input class="field-control" type="number" min="0" step="50" inputmode="decimal" data-acct-buffer="' + escapeAttr(account.id) + '" value="' + escapeAttr(buf == null ? "" : buf) + '" placeholder="a buffer, e.g. 500"></label>' +
    (list ? '<ul class="fc-list">' + list + '</ul>' : '') +
    '<p class="ledger-note" style="margin:6px 0 0">From today\'s balance: pay on the rhythm it has landed here before' + (f.payFound ? '' : ' (none logged into this account yet, so none is counted)') +
    ', ' + (f.billCount ? 'the bills paid from this account and card repayments it makes, on their days' : 'bills on their days (none paid from this account are on the calendar)') +
    ', and day-to-day spending of about ' + money(f.spendDaily) + ' a day.' + (upcoming.some(e => e.kind === "habit") ? ' Confirmed spending habits are counted on their expected dates.' : '') + ' Property and savings-funded event purchases are counted separately from day-to-day spending. Dated event and settlement payments appear here when assigned to this account.</p>';
}
export function renderBalanceForecastChart(account, today){
  var host = typeof document !== "undefined" && document.getElementById("acctForecastChart");
  if(!host) return;
  var f = accountForecast(state, account, today || localDateStr(), 90, fullOpts());
  if(!f) return;
  var pts = f.points.map(function(p){ return { x: Date.parse(p.date + "T00:00:00"), y: p.balance }; });
  var series = [{ label: "Balance", colorClass: "series-color-0", points: pts }];
  if(f.buffer != null) series.push({ label: "Buffer", colorClass: "series-color-3", dashed: true, points: [{ x: pts[0].x, y: f.buffer }, { x: pts[pts.length - 1].x, y: f.buffer }] });
  renderLineChart(host, series, { height: 200, stepped: true, baseline: "auto", yFormat: function(x){ return fmtCurrency0.format(x); }, xFormat: dateAxisFormat(pts), ariaLabel: "Balance over the next 90 days" });
}

// Home: only when an account is heading under its buffer.
export function lowBalanceCardHtml(today){
  today = today || localDateStr();
  var w;
  try { w = forecastWarnings(state, today, fullOpts()); } catch(e){ w = []; }
  if(!w.length) return "";
  w.sort((a, b) => a.forecast.below.date.localeCompare(b.forecast.below.date));
  return '<section class="home-card home-lowbal" data-home-card="lowbal" aria-labelledby="homeCashWarningTitle">' +
    '<div class="home-card-heading"><h2 class="home-k" id="homeCashWarningTitle">Account cash warning</h2><small>Next 90 days</small></div>' +
    '<ul class="home-list">' + w.map(function({ account, forecast }){
      const { date, balance } = forecast.below;
      const when = date === today ? "Today" : fmtDate(date);
      return '<li><button type="button" class="home-lowbal-row" data-home-account-forecast="' + escapeAttr(account.id) + '">' +
        '<strong class="home-lowbal-account">' + escapeAttr(account.name) + '</strong>' +
        '<span class="home-lowbal-detail"><time datetime="' + escapeAttr(date) + '">' + escapeAttr(when) + '</time> · <b class="' +
        (balance < 0 ? 'low-negative' : 'low-buffer') + '">' + preciseMoney(balance) +
        '</b> projected · ' + preciseMoney(Number(account.buffer)) + ' buffer</span>' +
        '<span class="home-lowbal-action">View forecast</span></button></li>';
    }).join("") + '</ul></section>';
}
