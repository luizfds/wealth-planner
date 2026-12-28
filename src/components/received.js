import { state } from "../state.js";
import { periodsOf } from "../calc/ledger.js";
import { incomeActuals, receiptTargets, receiptTargetKey, expectedReceived, usualPayoutCreditRatio } from "../calc/received.js";
import { takeHomeDrifts } from "../calc/takehome.js";
import { getTaxPeople, takeHomeAdjust } from "../calc/tax.js";
import { fmtCurrency0, fmtCurrency2, localDateStr, fmtDate } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { emptyStateHtml } from "../lib/empty.js";

// ---------------- Income → Received (v3.46.0) ----------------
//
// What arrived against each income line, beside what was planned — the income half of Expenses'
// "Actual vs. planned". Logged from the sheet below, the quick actions, or a bank import's money-in
// groups. calc/received.js holds the data and explains why it isn't in state.transactions.

var openRows = {};
export function renderReceived(){
  var el = typeof document !== "undefined" && document.getElementById("receivedBody");
  if(el) el.innerHTML = receivedPanelHtml();
}
export function toggleReceivedRow(key){ openRows[key] = !openRows[key]; }

// v3.153.0: take-home logged as the same round figure month after month ($6,000, $6,000, $6,000) —
// what's moved into an account, more likely than what a payslip pays. The amount, or null.
export function roundTakeHome(person){
  var logs = (state.incomeLog || []).filter(function(r){ return r.target === "net:" + person && r.date; })
    .sort(function(a, b){ return a.date < b.date ? 1 : -1; }).slice(0, 3);
  if(logs.length < 3) return null;
  var a = Number(logs[0].amount);
  var round = logs.filter(function(r){ return Number(r.amount) === a; }).length >= 2 && logs.every(function(r){ return Number(r.amount) % 100 === 0; });
  return round ? a : null;
}
// A person's own after-tax income row (typed, Net) whose monthly amount is within $5 of `diff`.
export function afterTaxInPay(person, diff){
  return (state.income || []).find(function(i){
    return i.person === person && i.incomeType === "Net" && !i.computed && Math.abs(periodsOf(Number(i.amount) || 0, i.freq).monthly - diff) <= 5;
  }) || null;
}
export function receivedPanelHtml(monthStr){
  // A holding with no expected distribution and nothing logged this year is just noise in the list;
  // it stays one tap away in the sheet.
  var rows = incomeActuals(monthStr).filter(function(r){ return r.kind !== "payout" || r.planned > 0 || r.rows.length; });
  if(!rows.length) return emptyStateHtml("Add an income row, a rental property or a holding and you can log what actually arrives against it.", { add: true, label: "+ Add income" });
  var anyLogged = rows.some(function(r){ return r.rows.length; });
  return takeHomeHtml(localDateStr()) + (anyLogged ? "" : '<p class="ledger-note" style="margin:0 0 10px">Nothing logged yet. Each time pay, rent or a distribution lands, log it here — or assign the money-in rows of a bank import — and this shows it against the plan.</p>') +
    '<div class="rcv-list">' + rows.map(function(r){
      // MO-15: no plan means no bar and no verdict — a holding with payouts but no per-unit
      // estimate used to read "$221 of $0" with a full bar and "as planned", which is the
      // opposite of what happened. Deriving a plan from past payouts would invent an
      // expectation the holding never promised, so it says plainly that none is set.
      var hasPlan = r.planned > 0;
      var pct = hasPlan ? Math.min(100, r.received / r.planned * 100) : 0;
      var diff = r.received - r.planned;
      // v3.151.1: take-home that's a little over by what an after-tax payment comes to — a phone
      // reimbursement paid with the salary — says so, rather than reading as a pay rise.
      var inPay = r.kind === "net" && diff > 0 && !r.included?.length ? afterTaxInPay(String(r.key).slice(4), diff) : null;
      var rounded = r.kind === "net" && Math.abs(diff) >= 1 ? roundTakeHome(String(r.key).slice(4)) : null;
      var status = !r.rows.length ? '<span class="rcv-status muted">nothing logged ' + escapeAttr(r.period) + '</span>'
        : inPay ? '<span class="rcv-status up">+' + fmtCurrency0.format(diff) + ' — ' + escapeAttr(inPay.what || "an after-tax payment") + ' in the same pay</span>'
        : !hasPlan ? '<span class="rcv-status muted">no estimate set</span>'
        : (Math.abs(diff) >= 1
          ? '<span class="rcv-status ' + (diff >= 0 ? "up" : "down") + '">' + (diff >= 0 ? "+" : "−") + fmtCurrency0.format(Math.abs(diff)) + (diff >= 0 ? " more" : " short") + '</span>'
          : '<span class="rcv-status up">as planned</span>');
      var open = !!openRows[r.key];
      return '<div class="rcv-row' + (open ? " open" : "") + '" data-rcv-key="' + escapeAttr(r.key) + '">' +
        '<button type="button" class="rcv-summary" data-rcv-toggle="' + escapeAttr(r.key) + '" aria-expanded="' + open + '">' +
          '<span class="rcv-name">' + escapeAttr(r.label) + '<small>' + escapeAttr(r.period) + '</small></span>' +
          '<span class="rcv-figs"><b>' + fmtCurrency0.format(r.received) + '</b>' + (hasPlan ? ' of ' + fmtCurrency0.format(r.planned) : ' received') + '</span>' +
          '<span class="rcv-bar"><span style="width:' + pct.toFixed(1) + '%"></span></span>' + status +
          (rounded != null ? '<span class="rcv-hint">Logged as a round ' + fmtCurrency0.format(rounded) + ' most months — what\'s moved across, or the payslip\'s net pay? Reading a payslip (Tax → This year) logs the exact figure.</span>' : '') +
        '</button>' +
        (open ? '<div class="rcv-detail">' + (r.rows.length
          ? r.rows.map(function(x){
              return '<div class="rcv-item"><span>' + escapeAttr(fmtDate(x.date, { year: true })) + (x.what ? ' · ' + escapeAttr(x.what) : '') + '</span><b>' + fmtCurrency2.format(x.amount) + '</b>' +
                '<button type="button" class="icon-btn btn-danger" data-rcv-del="' + escapeAttr(x.id) + '" aria-label="' + escapeAttr("Delete " + (x.what || "the record") + " received " + fmtDate(x.date, { year: true })) + '">✕</button></div>';
            }).join("")
          : '<p class="ledger-note" style="margin:0">Nothing logged ' + escapeAttr(r.period) + '.</p>') +
          '<button type="button" class="btn btn-sm btn-ghost" data-rcv-log="' + escapeAttr(r.key) + '">+ Log ' + escapeAttr(r.kind === "payout" ? "a distribution" : r.kind === "rent" ? "rent" : "pay") + '</button></div>' : '') +
      '</div>';
    }).join("") + '</div>';
}

// v3.87.0: take-home that has sat off the plan for three months, and any adjustment in force.
var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function takeHomeHtml(today){
  var drifts = takeHomeDrifts(today);
  var out = drifts.map(function(d){
    var below = d.gap < 0;
    return '<div class="th-card" data-th-person="' + escapeAttr(d.person) + '"><p><b>' + escapeAttr(d.person) + '\'s take-home has landed about ' + fmtCurrency0.format(Math.abs(d.gap)) + '/mo ' + (below ? "below" : "above") + ' the plan</b> for three months — ' +
      d.months.map(function(m){ return MON[Number(m.ym.slice(5, 7)) - 1] + ' ' + fmtCurrency0.format(m.received); }).join(", ") + ' against ' + fmtCurrency0.format(d.plan) + '.</p>' +
      '<p class="ledger-note">' + (below ? "Usually extra tax withheld (it comes back as a refund), salary sacrifice, or a share plan taken from pay. " : "Usually a pay rise the gross figure doesn't have yet — if so, update the salary row instead. ") +
      'Planning with what actually lands keeps cash flow and projections honest; the tax figures still come from gross pay.</p>' +
      '<button type="button" class="btn btn-sm" data-th-apply="' + escapeAttr(d.person) + '" data-th-value="' + d.suggestedAdjust + '">Plan take-home at ' + fmtCurrency0.format(d.actual) + '/mo</button></div>';
  }).join("");
  var set = getTaxPeople().filter(function(p){ return takeHomeAdjust(p) && !drifts.some(function(d){ return d.person === p; }); });
  out += set.map(function(p){
    var adj = takeHomeAdjust(p);
    return '<p class="ledger-note th-set">' + escapeAttr(p) + '\'s take-home is planned at what lands, ' + fmtCurrency0.format(Math.abs(adj)) + '/mo ' + (adj < 0 ? "below" : "above") + ' the tax estimate. ' +
      '<button type="button" class="link-btn" data-th-apply="' + escapeAttr(p) + '" data-th-value="0">Use the tax estimate</button></p>';
  }).join("");
  return out;
}

// ---------------- The sheet ----------------
export var receivedSheet = null;
export function openReceivedSheet(target, date){
  var targets = receiptTargets();
  receivedSheet = { target: receiptTargetKey(target) || (targets[0] && targets[0].key) || "", date: date || "" };
}
export function closeReceivedSheet(){ receivedSheet = null; }
export function setReceivedTarget(key){ if(receivedSheet) receivedSheet.target = key; }

export function receivedSheetHtml(){
  if(!receivedSheet) return "";
  var targets = receiptTargets();
  var chips = targets.map(function(t){
    var on = receivedSheet.target === t.key;
    return '<button type="button" class="qlog-chip' + (on ? " is-selected" : "") + '" data-rcv-chip="' + escapeAttr(t.key) + '" aria-pressed="' + on + '">' + escapeAttr(t.label) + '</button>';
  }).join("");
  var cur = targets.find(function(t){ return t.key === receivedSheet.target; });
  // Item 276: the sheet offers the expected amount — filled in, not just a placeholder — so
  // logging a pay is confirming it. What the figure is comes with it, so a wrong one is
  // obvious; an irregular target has no usual amount, and the sheet says so instead.
  var exp = expectedReceived(receivedSheet.target);
  const usualAccounts=new Set(state.income.filter(r=>r.person && "net:"+r.person===cur?.key && r.incomeType==="Gross" && !r.irregular && r.account).map(r=>r.account));
  const accounts=state.accounts.filter(a=>["savings","everyday","offset"].includes(a.type));
  const depositAccount=cur?.kind==="net" && accounts.length ? '<label>Paid into<select class="field-control" id="rcvAccount"><option value="">Unspecified</option>'+
    accounts.map(a=>'<option'+(usualAccounts.size===1 && usualAccounts.has(a.name)?' selected':'')+'>'+escapeAttr(a.name)+'</option>').join("")+'</select></label>' : "";
  // MO-14: a distribution's franking credit, asked for on the sheet instead of silently lost.
  // The holding's usual ratio (from its past payouts) fills it in once the cash is typed, and
  // the last payout's figure is named so a different one is obvious — 0 for unfranked income.
  var creditField = "";
  if(cur && cur.kind === "payout"){
    var asset = state.assets[Number(String(receivedSheet.target).slice(7))];
    var usual = usualPayoutCreditRatio(asset);
    creditField = '<div class="qlog-amount-row"><span class="qlog-currency" aria-hidden="true">+$</span>' +
      '<input type="number" step="0.01" min="0" inputmode="decimal" id="rcvCredit" class="qlog-amount" value="" placeholder="0.00"' +
      (usual ? ' data-credit-ratio="' + usual.ratio.toFixed(4) + '"' : '') + ' aria-label="Franking credit"></div>' +
      '<p class="qlog-context">Franking credit, from the payment advice — 0 for unfranked or foreign income.' +
      (usual ? ' Last time: ' + fmtCurrency2.format(usual.lastCredit) + ' on ' + fmtCurrency2.format(usual.lastCash) + ' cash, so it fills in at that rate until you change it.' : '') + '</p>';
  }
  return '<div class="review-backdrop" data-rcv-backdrop>' +
    '<div class="review-panel qlog-panel" role="dialog" aria-modal="true" aria-label="Log income received">' +
      '<div class="review-head"><h4>Log income received</h4><button type="button" class="icon-btn" data-rcv-close aria-label="Close">✕</button></div>' +
      '<div class="qlog-amount-row"><span class="qlog-currency" aria-hidden="true">+$</span>' +
        '<input type="number" step="0.01" inputmode="decimal" id="rcvAmount" class="qlog-amount" value="' + (exp ? exp.amount.toFixed(2) : "") + '" placeholder="' + (exp ? exp.amount.toFixed(2) : "0.00") + '" aria-label="Amount received"></div>' +
      (exp ? '<p class="qlog-context">Expected ' + fmtCurrency2.format(exp.amount) + ' — ' + escapeAttr(exp.why) + '. Change it if this one was different.</p>'
        : '<p class="qlog-context">' + (cur && cur.irregular ? "No usual amount for this one — it varies, so type what arrived." : "No usual amount worked out — type what arrived.") + '</p>') +
      creditField + depositAccount +
      '<div class="qlog-section-label">What was it?</div>' +
      (targets.length ? '<div class="qlog-chips">' + chips + '</div>' : '<p class="qlog-empty">Add an income row first.</p>') +
      (cur && cur.kind === "net" ? '<p class="qlog-context">Enter the full amount that landed in your account.' +
        (cur.included?.length ? ' Includes ' + escapeAttr(cur.included.map(row => row.label).join(', ')) + ' when paid together.' : '') + '</p>' : '') +
      (cur && cur.kind === "rent" ? '<p class="qlog-context">What the agent paid you, after their fees.</p>' : '') +
      (cur && cur.kind === "payout" ? '<p class="qlog-context">Recorded as a payment on this holding — it counts toward its return and the tax year.</p>' : '') +
      '<input type="text" id="rcvNote" class="qlog-note field-control" placeholder="Note (optional)" aria-label="Note (optional)">' +
      '<div class="qlog-date-row"><label class="qlog-date-label" for="rcvDate">Date</label><input type="date" id="rcvDate" class="qlog-date field-control" value="' + (receivedSheet.date || localDateStr()) + '"></div>' +
      '<button type="button" class="btn review-log-btn qlog-submit" data-rcv-submit' + (targets.length ? '' : ' disabled') + '>Log received</button>' +
    '</div></div>';
}
