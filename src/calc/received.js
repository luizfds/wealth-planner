import { state, genId } from "../state.js";
import { periodsOf, sumField, householdYearWindow, selectedMonth, monthPhrase } from "./ledger.js";
import { localDateStr } from "../lib/format.js";
import { getTaxPeople, computePersonTax, todayTaxFy } from "./tax.js";
import { fyLabel } from "./property.js";

// ---------------- Income received (v3.46.0) ----------------
//
// Transactions only ever recorded money going out (or coming back as a refund), so the app could
// say how this month's spending compared with the plan but had nothing to say about pay, rent or
// distributions. This is the other half: money in, logged against what it was planned as.
//
// It deliberately isn't state.transactions. Every spending figure in the app sums that array, and a
// salary instalment counted as negative spending is exactly the failure the bank import's comments
// warn about. Received money lives in state.incomeLog = [{id, date, amount, what, account, target}].
//
// A target is one of:
//   "net:<person>"   take-home pay — what lands from all of a person's Gross rows, so it's
//                    planned against their after-tax net income row, not the gross figures
//   "income:<id>"    a Net income row, received as-is
//   "rent:<propId>"  an investment property's rent, as the agent pays it (after their fees)
//   "oneoff:<rowId>" a bonus after tax (v3.80.0), once a year — split out of "net:<person>"
//   "refund:<person>" a tax refund (v3.80.0), planned at last finished year's estimate — or,
//                    when there is none (no income statements), at the current year's synthetic
//                    refund row (MO-16), labelled with its year so the two are never confused
//   "payout:<i>"     a distribution on holding state.assets[i] — written to that holding's
//                    payouts (v3.38.0), where it already counts toward the return and the tax year
export function incomeTargets(){
  var out = [];
  getTaxPeople().forEach(function(person){
    var today = localDateStr();
    // v3.151.0: the take-home row is what a payslip pays now; pay that has stopped since takes it down.
    var payRows = (state.income || []).filter(function(i){ return i.syntheticNetFor === person || (i.syntheticEndingFor && i.person === person && (!i.startDate || i.startDate <= today)); });
    out.push({ key: "net:" + person, label: person + " — take-home pay", kind: "net",
      monthly: payRows.reduce(function(t, i){ return t + periodsOf(Number(i.amount) || 0, i.freq).monthly; }, 0), irregular: false });
  });
  // v3.80.0: each bonus after tax, and each person's tax refund — once a year, not monthly.
  (state.income || []).forEach(function(i){
    if(!i.syntheticOneOffFor) return;
    var y = periodsOf(Number(i.amount) || 0, i.freq).yearly;
    out.push({ key: "oneoff:" + i.syntheticOneOffFor, label: i.what || "Bonus — after tax", kind: "oneoff", monthly: y / 12, yearly: y, irregular: true, account: i.account || "" });
  });
  var lastFy = todayTaxFy() - 1;
  getTaxPeople().forEach(function(person){
    var est = null;
    // v3.151.1: the return as lodged, when it's been recorded — not the app's estimate of it.
    var rec = state.taxYears && state.taxYears[lastFy], lodged = rec && rec.lodged && rec.lodged[person];
    var lodgedRefund = lodged && lodged.refund != null && isFinite(Number(lodged.refund)) ? Number(lodged.refund) : null;
    if(lodgedRefund != null) est = lodgedRefund;
    else { try { est = computePersonTax(person, { fy: lastFy }).refund; } catch(e){ est = null; } }
    var y = est != null && est > 0 ? Math.round(est * 100) / 100 : 0;
    // Only when there's a refund to expect, or one already logged — not a standing $0 line.
    var logged = (state.incomeLog || []).some(function(r){ return r.target === "refund:" + person; });
    if(!(y > 0) && !logged) return;
    out.push({ key: "refund:" + person, label: person + " — tax refund", kind: "refund", monthly: y / 12, yearly: y, irregular: true, estimated: lodgedRefund == null && est != null, lodged: lodgedRefund != null });
  });
  // MO-16: the budget plan counts the current year's refund estimate — the synthetic refund row
  // ($357.74 Alex + $1,487.26 Sam on the demo = $153.75/mo) — but the path above only makes a
  // target from last finished year's estimate, which needs income statements the demo has none
  // of, so the refund was planned income with nowhere to log it. A synthetic row yields a
  // target too, planned at the row's amount and labelled with its year — but only where the
  // last-year path didn't already make one, since the two are different years' refunds and
  // share the one "refund:<person>" key.
  var haveRefund = {};
  out.forEach(function(t){ if(t.kind === "refund") haveRefund[t.key] = true; });
  getTaxPeople().forEach(function(person){
    if(haveRefund["refund:" + person]) return;
    var row = (state.income || []).find(function(i){ return i.syntheticRefundFor === person && Number(i.amount) > 0; });
    if(!row) return;
    var y2 = Math.round(Number(row.amount) * 100) / 100;
    out.push({ key: "refund:" + person, label: person + " — tax refund (" + fyLabel(todayTaxFy()) + ")", kind: "refund", monthly: y2 / 12, yearly: y2, irregular: true, estimated: true });
  });
  (state.income || []).forEach(function(i){
    if(i.computed || i.syntheticNetFor || i.syntheticRentForProperty || i.incomeType === "Gross" || !i.id) return;
    out.push({ key: "income:" + i.id, label: i.what || "Income", kind: "income",
      monthly: periodsOf(Number(i.amount) || 0, i.freq).monthly, irregular: !!i.irregular,
      yearly: periodsOf(Number(i.amount) || 0, i.freq).yearly, account: i.account || "" });
  });
  (state.properties || []).forEach(function(p){
    if(p.kind !== "IP" || !(p.income || []).length) return;
    // What the agent actually pays out: rent less their computed fee.
    var fees = (p.expenses || []).filter(function(e){ return e.computed && /^pmFee/.test(e.id || ""); });
    out.push({ key: "rent:" + p.id, label: (p.what || "Property") + " — rent", kind: "rent",
      monthly: sumField(p.income, "monthly") - sumField(fees, "monthly"), irregular: false,
      account: (p.income[0] && p.income[0].account) || "" });
  });
  (state.assets || []).forEach(function(a, i){
    // Crypto pays nothing to log; a holding sold down to nothing has nothing left to pay.
    if(a.category !== "Shares" || a.market === "Crypto" || !(Number(a.quantity) > 0)) return;
    var perUnit = Number(a.dividendPerUnit) || 0;
    out.push({ key: "payout:" + i, label: (a.what || a.symbol || "Holding") + " — distribution", kind: "payout",
      monthly: perUnit * Number(a.quantity) / 12, irregular: true, yearly: perUnit * Number(a.quantity) });
  });
  return out;
}

export function canIncludeInSalary(item, income = state.income){
  return !!item?.id && !!item.person && item.incomeType === "Net" && !item.computed && !item.irregular &&
    (income || []).some(row => row.person === item.person && row.incomeType === "Gross" && !row.computed && !row.irregular);
}

function includedInSalary(key){
  return (state.income || []).filter(row => row.paidWithSalary === true && "net:" + row.person === key && canIncludeInSalary(row));
}

export function receiptTargetKey(key){
  if(!key?.startsWith("income:")) return key;
  const row = (state.income || []).find(item => item.id === key.slice(7));
  return row?.paidWithSalary === true && canIncludeInSalary(row) ? "net:" + row.person : key;
}

// Older backups can contain a salary receipt and its reimbursement on the same day.
// Combine those for the forecast only. Preserve each actual payment in the ledger.
export function salaryForecastReceipts(st){
  const log = st.incomeLog || [];
  const aliases = new Map((st.income || []).filter(row => row.paidWithSalary === true && canIncludeInSalary(row,st.income))
    .map(row => ["income:" + row.id,"net:" + row.person]));
  if(!aliases.size) return log;
  const receiptKey = (row,target) => JSON.stringify([target,row.date,row.account || ""]);
  const parts = new Map();
  for(const row of log){
    const target = aliases.get(row.target);
    if(!target) continue;
    const key = receiptKey(row,target);
    parts.set(key,(parts.get(key) || 0) + (Number(row.amount) || 0));
  }
  return log.filter(row => !aliases.has(row.target)).map(row => {
    const key = receiptKey(row,row.target), amount = parts.get(key);
    parts.delete(key);
    return amount ? { ...row, amount:r2(Number(row.amount) + amount) } : row;
  });
}

function salaryPartsInMonth(key, month){
  const window = monthBounds(month);
  return includedInSalary(key).filter(row => (!row.startDate || row.startDate <= window.end) && (!row.endDate || row.endDate >= window.start));
}

export function receiptTargets(month = localDateStr().slice(0,7)){
  return incomeTargets().filter(target => receiptTargetKey(target.key) === target.key).map(target => {
    if(target.kind !== "net") return target;
    const parts = salaryPartsInMonth(target.key,month);
    return { ...target, monthly:target.monthly + parts.reduce((sum,row) => sum + periodsOf(Number(row.amount) || 0,row.freq).monthly,0),
      included:parts.map(row => ({ key:"income:" + row.id, label:row.what || "an after-tax payment" })) };
  });
}

function inWindow(date, start, end){ return !!date && date >= start && date <= end; }
function monthBounds(monthStr){
  monthStr = monthStr || selectedMonth();
  var y = Number(monthStr.slice(0, 4)), m = Number(monthStr.slice(5, 7));
  var last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: monthStr + "-01", end: monthStr + "-" + String(last).padStart(2, "0") };
}

// Everything received against one target in a window, newest first: [{id, date, amount, what, payout?}].
export function receivedFor(key, start, end, includeSalaryParts = false){
  if(key.indexOf("payout:") === 0){
    var a = state.assets[Number(key.slice(7))];
    return ((a && a.payouts) || []).filter(function(p){ return inWindow(p.date, start, end); })
      .map(function(p){ return { id: p.id, date: p.date, amount: Number(p.cash) || 0, what: p.what || "", payout: true }; })
      .sort(function(x, y){ return x.date < y.date ? 1 : -1; });
  }
  const keys = new Set([key]);
  if(includeSalaryParts && key.startsWith("net:")) includedInSalary(key).forEach(row => keys.add("income:" + row.id));
  return (state.incomeLog || []).filter(function(r){ return keys.has(r.target) && inWindow(r.date, start, end); })
    .slice().sort(function(x, y){ return x.date < y.date ? 1 : -1; });
}

// Each target with what was planned and what arrived. A regular line is judged on this month; an
// irregular one (a bonus, a distribution) on the household's year, because a month says nothing
// about something paid twice a year.
export function incomeActuals(monthStr){
  var explicit = !!monthStr;
  monthStr = monthStr || selectedMonth();
  var mb = monthBounds(monthStr);
  var yw = householdYearWindow();
  return receiptTargets(monthStr).map(function(t){
    var win = t.irregular ? { start: yw.start, end: yw.end } : mb;
    var rows = receivedFor(t.key, win.start, win.end, true);
    var received = rows.reduce(function(s, r){ return s + (Number(r.amount) || 0); }, 0);
    var planned = t.irregular ? (t.yearly != null ? t.yearly : t.monthly * 12) : t.monthly;
    return Object.assign({}, t, { period: t.irregular ? yw.label : (explicit ? "this month" : monthPhrase(monthStr)), planned: Math.round(planned * 100) / 100,
      received: Math.round(received * 100) / 100, rows: rows });
  });
}

// ---------------- Predicting what should arrive (item 276) ----------------
//
// When a pay or rent is due, the received sheet offers the expected amount instead of a
// blank field — the user confirms it rather than typing it in, the way Catch up offers a
// bill at its planned amount. { amount, why } or null when no usual amount can be known.
//
//   net:<person>  one pay: what the last two pays were, when they agree and the latest is
//                 recent — that is what actually lands, whatever the plan says. Otherwise
//                 the plan's take-home for the month (the synthetic net row). A Gross
//                 row's freq is the salary's period, not the pay cycle — $96,000 Yearly
//                 says nothing about whether pay lands fortnightly — so the plan figure
//                 is monthly, the unit the received panel already judges pay on.
//   rent:<prop>   the month's rent less the manager's fee (the target's own monthly).
//   income:<id>   the Net row's own amount — it already is one payment, at the row's freq.
//   oneoff/refund/payout  irregular by nature: no prediction, and the sheet says so.
function r2(n){ return Math.round(n * 100) / 100; }
export function expectedReceived(key){
  var t = receiptTargets().find(function(x){ return x.key === key; });
  if(!t) return null;
  if(t.kind === "net"){
    var today = localDateStr();
    var cutoff = new Date(Date.parse(today + "T00:00:00Z") - 62 * 86400000).toISOString().slice(0, 10);
    var logs = (state.incomeLog || []).filter(function(r){ return r.target === key && r.date; })
      .sort(function(a, b){ return a.date < b.date ? 1 : -1; });
    const separate = t.included?.length && logs.slice(0,2).some(log =>
      receivedFor(key, log.date, log.date, true).some(row => row.target !== key));
    if(!separate && logs.length >= 2 && logs[0].date >= cutoff && Number(logs[0].amount) > 0 && Number(logs[0].amount) === Number(logs[1].amount))
      return { amount: r2(Number(logs[0].amount)), why: "what your last two pays were" };
    if(t.monthly > 0) return { amount: r2(t.monthly), why: "the plan's take-home for the month" };
    return null;
  }
  if(t.kind === "rent"){
    if(t.monthly > 0) return { amount: r2(t.monthly), why: "rent less the manager's fee" };
    return null;
  }
  if(t.kind === "income"){
    var row = (state.income || []).find(function(i){ return i.id === key.slice(7); });
    if(!row || row.irregular || row.oneOff || !(Number(row.amount) > 0)) return null;
    return { amount: r2(Number(row.amount)), why: "the line's usual " + String(row.freq || "Monthly").toLowerCase() + " amount" };
  }
  return null;
}

// MO-14: a holding's usual franking-credit ratio, from what its past payouts actually paid —
// not its frankedPct field, which can say 100 while the payouts run at 30% (the demo VAS does).
// { ratio, lastCash, lastCredit } or null when no payout with cash exists yet.
export function usualPayoutCreditRatio(asset){
  var pays = (asset && Array.isArray(asset.payouts) ? asset.payouts : []).filter(function(p){ return Number(p.cash) > 0; });
  if(!pays.length) return null;
  var cash = pays.reduce(function(s, p){ return s + (Number(p.cash) || 0); }, 0);
  var credit = pays.reduce(function(s, p){ return s + (Number(p.credit) || 0); }, 0);
  if(!(cash > 0)) return null;
  var last = pays.slice().sort(function(a, b){ return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }).pop();
  return { ratio: credit / cash, lastCash: Number(last.cash) || 0, lastCredit: Number(last.credit) || 0 };
}

// Records money received. Returns the record (or the payout) so the caller can undo it.
export function logIncomeReceived(entry){
  var key = receiptTargetKey(String(entry.target || ""));
  var amount = Math.abs(Number(entry.amount) || 0);
  var date = entry.date || localDateStr();
  if(!key || !(amount > 0)) return null;
  if(key.indexOf("payout:") === 0){
    var a = state.assets[Number(key.slice(7))];
    if(!a) return null;
    if(!Array.isArray(a.payouts)) a.payouts = [];
    // MO-14: the credit used to be hardcoded 0 — a $221 distribution with a $66.30 credit
    // logged the cash and silently lost the credit. It arrives with the entry now (the
    // Received sheet asks for it on payout targets); blank stays 0 for unfranked income.
    var p = { id: genId("po"), date: date, cash: amount, credit: Math.max(0, Math.round((Number(entry.credit) || 0) * 100) / 100) };
    if(entry.what) p.what = String(entry.what);
    a.payouts.push(p);
    return { id: p.id, payout: true, target: key };
  }
  if(!Array.isArray(state.incomeLog)) state.incomeLog = [];
  var r = { id: genId("in"), date: date, amount: amount, what: String(entry.what || ""), account: String(entry.account || ""), target: key };
  state.incomeLog.push(r);
  return r;
}

// Removes a received record by id, wherever it lives. Returns a restore function, or null.
export function deleteIncomeReceived(id){
  var log = state.incomeLog || [];
  var i = log.findIndex(function(r){ return r.id === id; });
  if(i !== -1){
    var removed = log.splice(i, 1)[0];
    return function(){ state.incomeLog.splice(Math.min(i, state.incomeLog.length), 0, removed); };
  }
  for(var a = 0; a < (state.assets || []).length; a++){
    var list = state.assets[a].payouts || [];
    var j = list.findIndex(function(p){ return p.id === id; });
    if(j !== -1){
      var asset = state.assets[a], gone = list.splice(j, 1)[0];
      return function(){ asset.payouts.splice(Math.min(j, asset.payouts.length), 0, gone); };
    }
  }
  return null;
}
