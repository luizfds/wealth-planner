import { latestCardStatement } from "../calc/cardstatement.js";
import { state } from "../state.js";
import { ACCOUNT_TYPES, accountTypeLabel, accountSourceOptions, accountBalance, accountsOverview, cashBalanceRecords, isOwedType, isAgentType, rolledBalance } from "../calc/accounts.js";
import { categorySeries, observationDates } from "../calc/history.js";
import { transactionAccount } from "./expenses-lines.js";
import { currentStatementCycle } from "../calc/ledger.js";
import { sparklineHtml, renderLineChart, dateAxisFormat } from "../lib/charts.js";
import { fmtCurrency0, fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { detailLinkHtml } from "./detail.js";
import { accountAutoPaysHtml } from "./autopay.js";
import { emptyStateHtml } from "../lib/empty.js";
import { keepUi } from "../lib/keepui.js";
import { accountOwnerName, ownerLensOf, looseLensOf, lensTotals, ownerLensOptions } from "../calc/ownerlens.js";
import { getTaxPeople } from "../calc/tax.js";

// ---------------- Mine / Yours / Ours (V4 improvements) ----------------
//
// The lens is a view setting, per device like the mode (0016): a partner on
// another device can look at their own money while sync keeps the household.
// Stored under wealthPlanner.accountsOwner; a name that is no longer one of the
// household's people falls back to Everyone.
export var accountsUi = { owner: "all" };
try {
  var savedLens = typeof localStorage !== "undefined" && localStorage.getItem("wealthPlanner.accountsOwner");
  if(savedLens) accountsUi.owner = savedLens;
} catch(e){}
export function setAccountsOwnerLens(value){
  accountsUi.owner = value || "all";
  try { if(typeof localStorage !== "undefined") localStorage.setItem("wealthPlanner.accountsOwner", accountsUi.owner); } catch(e){}
}
function accountsOwnerLens(people){
  var v = accountsUi.owner;
  if(v === "all" || v === "shared" || (people || []).indexOf(v) !== -1) return v;
  return "all";
}

// ---------------- Accounts → Accounts (v3.56.0) ----------------
// Every place money sits, grouped the way a bank app groups them — cash, cards, loans — each with
// its balance, when it was last updated, and its history. calc/accounts.js says where each balance
// is stored; this lays them out. Rows open to edit (name, type, where the balance comes from, the
// card's cycle and limit); "Update balance" is on the row itself because it's the thing done most.
export var openAccounts = {};
export var balanceEditing = {};

var GROUPS = [
  { key: "cash", title: "Bank accounts", types: ["everyday", "savings", "offset"] },
  { key: "cards", title: "Credit cards", types: ["credit"] },
  { key: "loans", title: "Loans", types: ["loan"] },
  { key: "agents", title: "Property managers", types: ["agent"] }
];
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function shortDate(iso){ return iso ? Number(iso.slice(8, 10)) + " " + MONTHS[Number(iso.slice(5, 7)) - 1] + (iso.slice(0, 4) !== localDateStr().slice(0, 4) ? " " + iso.slice(0, 4) : "") : ""; }
function daysSince(iso, today){ return iso ? Math.round((Date.parse(today) - Date.parse(iso)) / 86400000) : null; }

function cashDetailsHtml(link, bal, chart = ""){
  var src = bal.source;
  if(!src) return "";
  var info = "";
  if(src.kind === "asset"){
    var rate = src.record.interestRate;
    info = '<div class="acct-cash-fact"><span>Interest rate</span><b>' + (rate == null ? "Not entered" : escapeAttr(String(rate)) + "% p.a.") +
      '</b><button type="button" class="btn btn-sm btn-ghost" data-acct-rate="' + escapeAttr(link) + '">Edit rate</button></div>';
  }
  if(src.kind === "offset"){
    info = '<div class="acct-cash-fact"><span>Linked loan</span>' +
      detailLinkHtml("loan", src.record.id, src.record.what || src.property.what || "Property loan", "btn btn-sm btn-ghost acct-linked-loan") + '</div>';
  }
  var history = bal.history.filter(h => h && h.date).sort((a, b) => b.date.localeCompare(a.date));
  return info + '<details class="acct-balance-history"><summary>Balance history</summary>' +
    (history.length ? chart + '<ul>' + history.map(h => '<li><time datetime="' + escapeAttr(h.date) + '">' + escapeAttr(fmtDate(h.date, { year: true })) +
      '</time><b>' + fmtCurrency2.format(Number(h.value) || 0) + '</b></li>').join("") + '</ul>'
      : '<p class="ledger-note">Use Update to record a balance.</p>') + '</details>';
}

function balanceEditorHtml(id, idx, balance, name, owed){
  var loose = idx == null;
  var fields = loose ? ' data-cash-balance="' + escapeAttr(id) + '"' : ' data-acct-index="' + escapeAttr(String(idx)) + '"';
  var save = loose ? 'data-cash-save="' + escapeAttr(id) + '"' : 'data-acct-bal-save="' + escapeAttr(String(idx)) + '"';
  return '<div class="acct-bal-edit"><label><span>' + (owed ? "Owed today" : "Balance today") +
    ' $</span><input type="number" step="0.01" class="acct-bal-input field-control"' + fields + ' value="' +
    escapeAttr(balance == null ? "" : String(balance)) + '" aria-label="' + escapeAttr(name + (owed ? " amount owed" : " balance")) + '"></label>' +
    '<button type="button" class="btn btn-sm btn-primary" ' + save + '>Save</button>' +
    '<button type="button" class="btn btn-sm btn-ghost" data-acct-bal-cancel="' + escapeAttr(id) + '">Cancel</button></div>';
}

function sourceSelectHtml(a, idx){
  var opts = accountSourceOptions(a);
  if(isAgentType(a.type)){
    return '<label class="acct-field acct-field-wide"><span>Manages</span><select class="acct-mgmt-link field-control" data-acct-index="' + idx + '">' +
      '<option value="">— pick the property —</option>' +
      opts.map(function(o){ return '<option value="' + escapeAttr(o.key) + '"' + (a.link === o.key ? " selected" : "") + '>' + escapeAttr(o.label) + (o.usedBy ? " (also on " + escapeAttr(o.usedBy) + ")" : "") + '</option>'; }).join("") + '</select></label>';
  }
  var none = a.type === "offset" ? "— pick the loan it offsets —" : isOwedType(a.type) ? "Nothing yet — the first balance adds a debt" : "Nothing yet — the first balance adds it to Cash";
  return '<label class="acct-field acct-field-wide"><span>Balance comes from</span><select class="acct-mgmt-link field-control" data-acct-index="' + idx + '">' +
    '<option value="">' + escapeAttr(none) + '</option>' +
    opts.map(function(o){
      return '<option value="' + escapeAttr(o.key) + '"' + (a.link === o.key ? " selected" : "") + '>' + escapeAttr(o.label) + (o.usedBy ? " (also on " + escapeAttr(o.usedBy) + ")" : "") + '</option>';
    }).join("") + '</select></label>';
}

function ownerFieldHtml(a, idx){
  // Only a household with more than one person has anything to own: with one,
  // every row is theirs, and the lens itself is hidden.
  var people = getTaxPeople();
  if(people.length < 2) return "";
  return '<label class="acct-field"><span>Owner</span><select class="acct-mgmt-owner field-control" data-acct-index="' + idx + '" aria-label="Owner of ' + escapeAttr(a.name || "account") + '">' +
    '<option value="">Shared</option>' +
    people.map(function(p){ return '<option value="' + escapeAttr(p) + '"' + (a.person === p ? " selected" : "") + '>' + escapeAttr(p) + '</option>'; }).join("") +
    '</select></label>';
}

export function accountRowHtml(a, idx, today){
  today = today || localDateStr();
  var bal = accountBalance(a);
  var rolled = rolledBalance(a, { today: today, accountOf: transactionAccount });
  if(rolled.count) bal = Object.assign({}, bal, { balance: rolled.balance });
  var open = !!openAccounts[a.id];
  var editing = !!balanceEditing[a.id];
  var owed = bal.owed;
  var agent = isAgentType(a.type);
  var cash = GROUPS[0].types.includes(a.type);
  var amount = agent
    ? '<span class="acct-bal muted">pays from the rent</span>'
    : bal.balance == null
    ? '<span class="acct-bal muted">no balance</span>'
    : '<span class="acct-bal' + (owed && bal.balance > 0 ? " owed" : "") + '">' + (owed && bal.balance > 0 ? "−" : "") + fmtCurrency0.format(Math.abs(bal.balance)) + '</span>';
  var age = daysSince(bal.date, today);
  var sub = [accountTypeLabel(a.type)];
  // The lens's owner, when the row has one — a shared row says nothing extra.
  var ownerName = accountOwnerName(a, state);
  if(ownerName) sub.push(ownerName);
  if(agent && bal.source) sub.push(bal.source.label);
  // v3.112.0: "18 Oct balance + 19 since" when what's been logged since has moved it.
  if(bal.date) sub.push(rolled.count ? shortDate(bal.date) + " balance + " + rolled.count + " since" : "updated " + shortDate(bal.date));
  if(a.type === "credit"){
    var c = currentStatementCycle(a.statementStartDay || 1, today);
    const imported = latestCardStatement(state, a.id);
    sub.push(imported ? "Last statement " + shortDate(imported.start) + "–" + shortDate(imported.end) :
      "Estimated cycle " + shortDate(c.start) + "–" + shortDate(c.end));
    if(Number(a.limit) > 0) sub.push(fmtCurrency0.format(Math.max(0, Number(a.limit) - (bal.balance || 0))) + " of " + fmtCurrency0.format(Number(a.limit)) + " available");
  }
  var stale = bal.balance != null && age != null && age > 35;
  // v3.128.0: its own page — beside the toggle, since a button can't sit inside another.
  var details = cash ? '<button type="button" class="btn btn-sm btn-ghost" data-acct-toggle="' + escapeAttr(a.id) +
    '" aria-expanded="' + open + '">Details</button>' : detailLinkHtml("account", a.id, "Details", "acct-card-detail btn btn-sm btn-ghost");
  var actions = (a.id && !editing ? details : '') + (editing || agent ? '' : '<button type="button" class="btn btn-sm btn-ghost acct-card-update" data-acct-bal="' + escapeAttr(a.id) + '"' +
        (a.type === "offset" && !bal.source ? ' disabled title="Pick the loan it offsets first"' : '') + ' aria-label="Update ' + escapeAttr(a.name || "account") + ' balance">Update</button>');
  var summary = '<div class="acct-card-main">' +
      '<button type="button" class="acct-card-toggle" data-acct-toggle="' + escapeAttr(a.id) + '" aria-expanded="' + open + '">' +
        '<span class="acct-card-name">' + escapeAttr(a.name || "Unnamed account") + '</span>' +
        '<span class="acct-card-sub' + (stale ? " warn" : "") + '">' + escapeAttr(sub.join(" · ")) + (stale ? " — " + age + " days ago" : "") + '</span>' +
      '</button>' +
      '<span class="acct-card-spark">' + sparklineHtml(bal.history.slice(-12), { width: 56, height: 20 }) + '</span>' +
      amount + (actions ? '<div class="acct-layout-actions">' + actions + '</div>' : '') +
    '</div>';
  var balanceRow = editing ? balanceEditorHtml(a.id, idx, bal.balance, a.name || "Account", owed) : "";
  var chart = '<div class="acct-field-wide acct-chart" data-acct-chart="' + escapeAttr(a.id) + '"></div>';
  var settings = open
    ? '<div class="acct-card-edit">' +
        (agent || cash ? "" : chart) +
        '<label class="acct-field acct-field-wide"><span>Name</span><input type="text" class="acct-mgmt-name field-control" data-acct-index="' + idx + '" value="' + escapeAttr(a.name || "") + '" placeholder="Account name" aria-label="Account name"></label>' +
        '<label class="acct-field"><span>Type</span><select class="acct-mgmt-type field-control" data-acct-index="' + idx + '" aria-label="Account type">' +
          ACCOUNT_TYPES.map(function(t){ return '<option value="' + t.key + '"' + (a.type === t.key ? " selected" : "") + '>' + t.label + '</option>'; }).join("") + '</select></label>' +
        ownerFieldHtml(a, idx) +
        (a.type === "credit"
          ? '<label class="acct-field"><span>Typical cycle starts on day</span><input type="number" min="1" max="28" step="1" class="acct-mgmt-day field-control" data-acct-index="' + idx + '" value="' + (a.statementStartDay || 1) + '" aria-label="Statement start day (1-28)"></label>' +
            '<label class="acct-field"><span>Limit $</span><input type="number" min="0" step="100" class="acct-mgmt-limit field-control" data-acct-index="' + idx + '" value="' + (a.limit != null ? a.limit : "") + '" placeholder="optional" aria-label="Credit limit"></label>' +
            // v3.139.0: paid in full by direct debit — the repayment is then taken as made on its day.
            '<label class="acct-field"><span>Paid in full by direct debit from</span><select class="acct-mgmt-autopay field-control" data-acct-index="' + idx + '" aria-label="Paid in full by direct debit from">' +
              '<option value="">— not set: I log each repayment —</option>' + (state.accounts || []).filter(function(x){ return x && x.name && x !== a && ["everyday", "savings", "offset"].indexOf(x.type) !== -1; }).map(function(x){ return '<option value="' + escapeAttr(x.name) + '"' + (a.autoPayFrom === x.name ? " selected" : "") + '>' + escapeAttr(x.name) + '</option>'; }).join("") +
              (a.autoPayFrom && !(state.accounts || []).some(function(x){ return x.name === a.autoPayFrom; }) ? '<option value="' + escapeAttr(a.autoPayFrom) + '" selected>' + escapeAttr(a.autoPayFrom) + ' (deleted)</option>' : '') + '</select></label>' +
            '<label class="acct-field"><span>Repayment on day</span><input type="number" min="1" max="31" step="1" class="acct-mgmt-payday field-control" data-acct-index="' + idx + '" value="' + (a.payDay || "") + '" placeholder="from your repayments" aria-label="Repayment day of the month"></label>'
          : '') +
        sourceSelectHtml(a, idx) +
        '<p class="ledger-note acct-field-wide" style="margin:0">' + (a.type === "credit"
          ? "The limit is only for “available” — what counts against net worth is what the card owes."
          : a.type === "offset" ? "An offset's balance is the one on its loan — it lowers the interest that loan charges."
          : agent ? "The bills the agent pays out of the rent — on a statement — are tagged with this account, so they never show as a debit to chase or money leaving your accounts. It has no balance of its own."
          : bal.source ? "Stored on " + escapeAttr(bal.source.label) + " — the same figure net worth and the projections use." : "Spending tagged with this account still works without a balance.") + '</p>' +
        accountAutoPaysHtml(a, today) +
        '<div class="acct-field-wide acct-card-del"><button type="button" class="btn btn-danger btn-sm row-del" data-acct-del="' + idx + '" aria-label="Delete account">Delete account</button></div>' +
      '</div>'
    : '';
  var edit = open && cash ? '<div class="acct-cash-details">' + cashDetailsHtml(a.link, bal, chart) +
    '<div class="acct-cash-links">' + detailLinkHtml("account", a.id, "Account activity", "btn btn-sm btn-ghost") +
    (bal.source?.kind === "asset" ? detailLinkHtml("asset", bal.source.record.id, "Cash record settings", "btn btn-sm btn-ghost") : '') +
    '</div><details class="acct-balance-history"><summary>Account settings</summary>' + settings + '</details></div>' : settings;
  // #428: an id, so Details → Manage lands on this card.
  return '<div class="acct-card' + (open ? " is-open" : "") + '"' + (a.id ? ' id="acct-card-' + escapeAttr(a.id) + '" tabindex="-1"' : '') + ' data-acct-index="' + idx + '">' + summary + balanceRow + edit + '</div>';
}

function unlinkedCashRowHtml(line){
  var open = !!openAccounts[line.link], editing = !!balanceEditing[line.link];
  var bal = accountBalance({ link: line.link, type: line.suggest });
  var key = escapeAttr(line.link);
  return '<div class="acct-card' + (open ? ' is-open' : '') + '" id="cash-card-' + key + '" tabindex="-1">' +
    '<div class="acct-card-main"><button type="button" class="acct-card-toggle" data-acct-toggle="' + key + '" aria-expanded="' + open + '">' +
    '<span class="acct-card-name">' + escapeAttr(line.label) + '</span><span class="acct-card-sub">' +
    (line.suggest === "offset" ? "Offset" : "Cash") + (bal.date ? ' · updated ' + escapeAttr(shortDate(bal.date)) : '') + '</span></button>' +
    '<span class="acct-card-spark"></span><span class="acct-bal">' + fmtCurrency0.format(line.value) + '</span>' +
    '<div class="acct-layout-actions">' + (editing ? '' : '<button type="button" class="btn btn-sm btn-ghost" data-acct-toggle="' + key +
    '" aria-expanded="' + open + '">Details</button><button type="button" class="btn btn-sm btn-ghost" data-cash-update="' + key +
    '" aria-label="Update ' + escapeAttr(line.label) + ' balance">Update</button>') +
    '<button type="button" class="btn btn-sm btn-ghost acct-link-cash" data-acct-adopt="' + key + '" data-acct-adopt-type="' + escapeAttr(line.suggest) + '">Link account</button></div></div>' +
    (editing ? balanceEditorHtml(line.link, null, line.value, line.label, false) : '') +
    (open ? '<div class="acct-card-edit"><div class="acct-field-wide">' + cashDetailsHtml(line.link, bal) +
      (bal.source?.kind === "asset" ? detailLinkHtml("asset", bal.source.record.id, "Cash record settings", "btn btn-sm btn-ghost") : '') + '</div></div>' : '') +
    '</div>';
}

export function accountsPageHtml(today){
  today = today || localDateStr();
  var ov = accountsOverview({ today: today, accountOf: transactionAccount });
  if(!ov.accounts.length && !ov.loose.length){
    return emptyStateHtml("No accounts yet. Add your everyday account, savings, cards and loans — each with its balance — and tag spending with the account it came out of.", { add: "#addAccountBtn", label: "+ Add account" });
  }
  // Mine / Yours / Ours: the lens filters rows within their groups — the groups
  // stay, so the page keeps its shape — and the totals are the lens's own, from
  // the same overview (calc/ownerlens.js), so they always agree with the rows.
  var people = getTaxPeople();
  var showLens = people.length > 1;
  var lens = showLens ? accountsOwnerLens(people) : "all";
  var totals = lens === "all" ? { held: ov.held, owed: ov.owed } : lensTotals(ov, state, lens, people);
  var lensLabel = lens === "all" ? "" : lens === "shared" ? "Shared" : lens;
  var lensControl = showLens
    ? '<div class="acct-lens"><label for="accountsOwnerLens">Whose money</label>' +
      '<select id="accountsOwnerLens" class="field-control" data-acct-lens aria-label="Whose money">' +
      ownerLensOptions(people).map(function(o){ return '<option value="' + escapeAttr(o.key) + '"' + (lens === o.key ? " selected" : "") + '>' + escapeAttr(o.label) + '</option>'; }).join("") +
      '</select><p class="ledger-note">Shared holds joint accounts and any row with no owner set — nothing is split or hidden from the household totals.</p></div>'
    : '';
  var cash = ov.loose.filter(function(l){ return !l.owed && (lens === "all" || looseLensOf(l, state, people) === lens); });
  var owed = ov.loose.filter(function(l){ return l.owed && (lens === "all" || looseLensOf(l, state, people) === lens); });
  var head = '<div class="acct-totals"><div><span>Cash held' + (lensLabel ? " · " + escapeAttr(lensLabel) : "") + '</span><b>' + fmtCurrency0.format(totals.held) + '</b></div>' +
    '<div><span>Total owed' + (lensLabel ? " · " + escapeAttr(lensLabel) : "") + '</span><b class="' + (totals.owed > 0 ? "owed" : "") + '">' + (totals.owed > 0 ? "−" : "") + fmtCurrency0.format(totals.owed) + '</b><small>Includes property loans</small></div></div>';
  var groups = GROUPS.map(function(g){
    var rows = state.accounts.map(function(a, i){ return { a: a, i: i }; }).filter(function(x){ return g.types.indexOf(x.a.type) !== -1 && (lens === "all" || ownerLensOf(x.a, state, people) === lens); });
    if(!rows.length) return "";
    return '<div class="acct-group"><div class="acct-group-title">' + g.title + '</div>' + rows.map(function(x){ return accountRowHtml(x.a, x.i, today); }).join("") + '</div>';
  });
  if(cash.length) groups[0] += '<section class="acct-group" id="accountsUnlinkedCash" tabindex="-1" aria-labelledby="unlinkedCashTitle">' +
    '<h3 class="acct-group-title" id="unlinkedCashTitle">Unlinked cash</h3>' +
    '<p class="ledger-note acct-cash-note">Included in cash held and net worth. Link an account to use it on transactions.</p>' +
    cash.map(unlinkedCashRowHtml).join("") + '</section>';
  groups = groups.filter(Boolean);
  var loose = owed.length
    ? '<div class="acct-group acct-loose"><div class="acct-group-title">Balances with no account yet</div>' +
        '<p class="ledger-note" style="margin:0 0 6px">These already count in net worth. Make each an account so it\'s updated here with the rest.</p>' +
        owed.map(function(l){
          return '<div class="acct-loose-row"><span>' + escapeAttr(l.label) + '</span><b class="' + (l.owed ? "owed" : "") + '">' + (l.owed && l.value > 0 ? "−" : "") + fmtCurrency0.format(Math.abs(l.value)) + '</b>' +
            '<button type="button" class="btn btn-sm btn-ghost" data-acct-adopt="' + escapeAttr(l.link) + '" data-acct-adopt-type="' + l.suggest + '">Make it an account</button></div>';
        }).join("") + '</div>'
    : '';
  var columns = groups.length > 1
    ? '<div class="acct-layout-columns"><div>' + groups[0] + '</div><div>' + groups.slice(1).join("") + '</div></div>'
    : groups.join("");
  // A lens with nothing under it says so, and where the rows went: the owner is
  // set on an account's card, which this lens is hiding — switch back to see them.
  var emptyLens = lens !== "all" && !groups.length && !loose;
  return lensControl + head + (emptyLens
    ? emptyStateHtml("Nothing under " + lensLabel + " yet — set an owner on an account's card to see it here, or switch the lens back to Everyone.", { done: true })
    : columns + loose);
}

export function renderAccountsPage(){
  var el = typeof document !== "undefined" && document.getElementById("accountsTable");
  if(!el) return;
  keepUi(function(){ el.innerHTML = accountsPageHtml(); renderAccountCharts(el); });
  var fold = document.getElementById("accountsCashHistory");
  if(fold){
    fold.hidden = !cashBalanceRecords(state).length;
    if(fold.open) renderCashHistory();
  }
}

export function renderCashHistory(){
  var host = document.getElementById("accountsCashChart");
  if(!host) return;
  var records = cashBalanceRecords(state);
  var days = observationDates(records.map(row => row.history), []);
  if(days.length < 2){
    host.innerHTML = '<p class="ledger-note">Record balances on two different dates to see cash and offsets over time.</p>';
    return;
  }
  var points = categorySeries(records, days);
  var latest = points[points.length - 1];
  host.innerHTML = '<div class="acct-cash-fact"><span>Recorded cash and offsets <small>' +
    escapeAttr(fmtDate(latest.dateLabel, { year: true })) + '</small></span><b>' +
    fmtCurrency0.format(latest.y) + '</b></div><div></div>';
  renderLineChart(host.lastElementChild, [{ label: "Cash and offsets", colorClass: "series-color-0", points: points }], {
    height: 200, yFormat: v => fmtCurrency0.format(v), xFormat: dateAxisFormat(points), xTickCount: Math.min(6, points.length),
    ariaLabel: "Recorded cash and offsets over time", baseline: "auto", stepped: true, alwaysLegend: false
  });
}
// An account's recorded balances as chart points, carried to today. Owed balances stay positive —
// the chart is "what it owes", read with the card's own label.
export function accountChartPoints(a, today){
  today = today || localDateStr();
  var b = accountBalance(a);
  var pts = (b.history || []).filter(function(h){ return h && h.date; }).map(function(h){ return { x: Date.parse(h.date + "T00:00:00"), y: Number(h.value) || 0, dateLabel: h.date }; });
  if(b.balance != null && (!pts.length || pts[pts.length - 1].dateLabel < today)) pts.push({ x: Date.parse(today + "T00:00:00"), y: b.balance, dateLabel: today });
  return pts;
}
function renderAccountCharts(root){
  Array.prototype.forEach.call(root.querySelectorAll("[data-acct-chart]"), function(host){
    var a = state.accounts.find(function(x){ return x.id === host.getAttribute("data-acct-chart"); });
    if(!a) return;
    var pts = accountChartPoints(a);
    if(pts.length < 2){ host.innerHTML = '<p class="ledger-note" style="margin:0">Update the balance now and then and its history draws here.</p>'; return; }
    renderLineChart(host, [{ label: a.name, colorClass: "series-color-0", points: pts }], {
      height: 160, yFormat: function(v){ return fmtCurrency0.format(v); }, xFormat: dateAxisFormat(pts),
      xTickCount: Math.min(5, pts.length), ariaLabel: (a.name || "Account") + " balance over time", baseline: "auto", stepped: true, alwaysLegend: false });
  });
}
