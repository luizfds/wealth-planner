import { escapeAttr } from "../lib/html.js";
import { fmtCurrency2, fmtDate } from "../lib/format.js";

export function recordedBalanceHtml(balance, today){
  const value = balance.balance;
  const date = balance.date;
  if(value == null) return '<p class="recorded-balance-empty">No balance recorded</p>';
  const old = date && Date.parse(today) - Date.parse(date) > 35 * 86400000;
  const freshness = date ? 'Recorded <time datetime="' + escapeAttr(date) + '">' + escapeAttr(fmtDate(date)) + '</time>'
    : 'Recording date unavailable';
  return '<div class="recorded-balance"><strong>' + fmtCurrency2.format(value) + '</strong>' +
    '<span class="recorded-balance-date' + (old ? ' needs-refresh' : '') + '">' + freshness + '</span></div>';
}

export function recordBalanceButtonHtml(account){
  return '<button type="button" class="btn btn-sm acct-record-btn" data-record-balance="' + escapeAttr(account.id) +
    '" aria-haspopup="dialog" aria-label="Update balance for ' + escapeAttr(account.name || "account") + '">Update balance</button>';
}
