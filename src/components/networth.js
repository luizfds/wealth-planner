import { allocationRoom, liquidityForecast } from "../calc/liquidity.js";
import { accountReservations, cashReservations } from "../calc/savegoals.js";
import { monthlyCashFlowForecast } from "../calc/cashflow.js";
import { liquidityInputs, liqUi } from "./dashboard.js";
import { hiddenPartsLineHtml } from "./parts.js";
import { state, saveBatch } from "../state.js";
import { netWorthList } from "../calc/networthlist.js";
import { netWorthComponents, toAudAmount, totalNetWorthValue, unconvertedHoldings } from "../calc/engine.js";
import { accountBalance, loggedSinceRecorded } from "../calc/accounts.js";
import { estimatesUplift } from "../calc/estimates.js";
import { localDateStr, fmtDate } from "../lib/format.js";
import { detailLinkHtml } from "./detail.js";
import { panel } from "./manage.js";
import { fmtCurrency0, fmtCurrency2, fmtCurrency2For } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { emptyStateHtml } from "../lib/empty.js";
import { openFigureDetails } from "./figuredetails.js";
import { recordedBalanceHtml, recordBalanceButtonHtml } from "./recordedbalance.js";
import { keepUi } from "../lib/keepui.js";

// ---------------- Net worth (v3.129.0) ----------------
// The overview the rail above Accounts, Investments and Property opens on: everything owned and
// owed in one list, each row to its own page.
function money(v){ return (v < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(v)); }
// Where each kind is managed: its page behind the list (#428), opened by the group's heading — Shares with its winners
// and losers, Super, Bank accounts, Property. The chips above are the one switcher: the page behind has none, and is
// titled with the group's name (ASSET_PAGE_TITLES; "Other things" is Vehicle and Other together).
var MANAGE = { cash: "accounts", invest: "assets/Shares", super: "assets/Super", property: "properties", other: "assets/Other", debts: "accounts" };
// What each card ends with: a row in the link colour naming what its page holds, so the way there reads as one — the
// heading's › alone didn't (the owner, after #438).
var FOOT = {
  cash: [{ go: "accounts", label: "All accounts and cards" }],
  invest: [{ go: "assets/Shares", label: "Performance, winners and losers" }],
  super: [{ go: "assets/Super", label: "Contributions and super over time" }],
  property: [{ go: "properties", label: "Loans, income and costs" }],
  other: [{ go: "assets/Other", label: "Each item's value over time" }],
  debts: [{ go: "accounts", label: "All accounts and cards" }, { go: "properties", label: "Property loans", when: function(r){ return r.kind === "loan"; } }]
};
function cashRecordLink(r){
  var source = (r.kind === "loan" ? "offset:" : "asset:") + r.id;
  var account = state.accounts.find(a => a.link === source && a.id);
  var card = account ? "acct-card-" + account.id : "cash-card-" + source;
  return '<button type="button" class="detail-link" data-go="accounts" data-go-record="' +
    escapeAttr(card) + '">' + escapeAttr(r.name) + '</button>';
}
function footHtml(g){
  var rows = (FOOT[g.key] || []).filter(function(f){ return !f.when || g.rows.some(f.when); });
  if(!rows.length) return "";
  // The accessible name starts with what it says (WCAG 2.5.3), then which card: Cash and Debts both have "All accounts".
  return '<div class="nw-foot">' + rows.map(function(f){
    return '<button type="button" class="nw-foot-link" data-go="' + f.go + '">' + escapeAttr(f.label) + '<span class="visually-hidden"> (' + escapeAttr(g.label) + ')</span><span aria-hidden="true">›</span></button>';
  }).join("") + '</div>';
}
function everydayCashHtml(accounts, today){
  if(!accounts.length) return "";
  return '<section class="nw-everyday" aria-labelledby="nwEverydayTitle"><h2 id="nwEverydayTitle">Everyday cash</h2><ul>' +
    accounts.map(account => '<li><div>' + detailLinkHtml("account", account.id, account.name || "Account", "nw-everyday-link") +
      recordedBalanceHtml(accountBalance(account), today) + '</div>' + recordBalanceButtonHtml(account) + '</li>').join("") +
    '</ul></section>';
}
// A blank amount only tracks a single linked goal. Explicit zero releases its reserve.
function linkedGoals(account){
  return state.savingsGoals.filter(g=>g.accounts?.includes(account.name));
}
function reserveEditor(id){
  const account=state.accounts.find(a=>a.id===id);
  if(!account) return;
  const goals=linkedGoals(account);
  if(!goals.length) return;
  const {limit,shared}=accountReservations(account);
  const signature=()=>JSON.stringify([state.accounts.find(a=>a.id===id),linkedGoals(account),accountReservations(account)]);
  const snapshot=signature();
  const dialog=panel("Allocate savings",'<form class="reserve-editor"><strong>'+escapeAttr(account.name)+' · '+fmtCurrency2.format(limit)+'</strong>'+
    '<p class="work-note">'+(shared?'Give each goal a share. Enter zero to release a share.':'Leave blank to track the balance without reserving it.')+' This does not transfer money.</p>'+
    goals.map(g=>'<label>'+escapeAttr(g.name)+' ($)<input type="number" class="field-control" min="0" step="0.01" inputmode="decimal" '+
      (shared?'required ':'')+'value="'+escapeAttr(String(g.reservations?.[id]??""))+'"></label>').join("")+
    '<output aria-live="polite"></output><button class="btn btn-primary">Save allocations</button></form>');
  const form=dialog.querySelector("form");
  const fields=[...form.querySelectorAll("input")];
  const output=form.querySelector("output");
  function refresh(){
    const left=Math.round(limit*100)-fields.reduce((sum,f)=>sum+Math.round(Number(f.value)*100),0);
    form.querySelector("button").disabled=left<0 || fields.some(f=>!f.validity.valid);
    output.textContent=fmtCurrency2.format(Math.abs(left)/100)+(left<0?" over the balance":" unallocated to goals");
    output.classList.toggle("cash-gap",left<0);
  }
  refresh();
  form.oninput=refresh;
  form.onsubmit=e=>{
    e.preventDefault();
    refresh();
    if(form.querySelector("button").disabled) return;
    if(signature()!==snapshot || goals.some((g,i)=>linkedGoals(account)[i]!==g)){
      output.textContent="The account or goals changed. Reopen allocations.";
      return;
    }
    if(saveBatch(["savingsGoals"],"Allocations updated",()=>{
      goals.forEach((g,i)=>{
        g.reservations={...g.reservations};
        if(!fields[i].value) delete g.reservations[id];
        else g.reservations[id]=Math.round(fields[i].valueAsNumber*100)/100;
      });
    })) dialog.close();
    else output.textContent="Could not save allocations. Reopen and try again.";
  };
}
function allocationsHtml(){
  const accounts=state.accounts.filter(a=>a.id && ["savings","everyday","offset"].includes(a.type) && linkedGoals(a).length);
  return '<details class="work-fold allocations"><summary>Allocate savings</summary>'+
    accounts.map(a=>{
      const {limit,requested,unresolved,conflict}=accountReservations(a);
      return '<button type="button" class="link-btn work-row" data-allocate="'+escapeAttr(a.id)+'"><span>'+escapeAttr(a.name)+
        '<small>'+fmtCurrency2.format(requested)+' reserved of '+fmtCurrency2.format(limit)+'</small></span><b>'+
        (unresolved || conflict?"Resolve":"Edit")+'</b></button>';
    }).join("")+
    '<button class="link-btn work-link" data-go="plan/goals" data-go-record="savingsGoalsBody">Link accounts to savings goals</button></details>';
}

function availableCashHtml(){
  if(!state.income.length && !state.shared.length) return "";
  const f=liquidityForecast(liquidityInputs(monthlyCashFlowForecast(12).months));
  if(f.startCash==null) return "";
  const goals=cashReservations();
  const {room,events,overlap}=allocationRoom(f,goals);
  const rows=[["Cash and offsets",f.startCash],["Buying costs and settlement",f.earmarked],
    ["Planned event payments",events],["Lowest forecast balance",f.lowest?.balance],
    ["Emergency reserve",f.reserveTarget],["Additional goal reserves",goals.total-(overlap||0)]];
  const reserved=room==null?null:f.reserveTarget+goals.total-(overlap||0);
  return '<details class="work-fold cash-position"><summary><span>Cash &amp; offsets<b>'+money(f.startCash)+'</b></span>'+
    '<span>Reserves<b>'+(reserved==null?'Review':money(reserved))+'</b></span>'+
    '<span>'+(room<0?'Funding gap':'Free cash')+'<b class="'+(room<0?'cash-gap':'')+'">'+(room==null?'Review':money(Math.abs(room)))+'</b></span>'+
    '<small>12-month outlook · See calculation</small></summary>'+
    (room==null?'<p class="work-note">'+escapeAttr(goals.unresolved?'Check allocations shared across goals.':f.missing?.[0] || 'Check reserve and settlement inputs.')+'</p>':'')+
    rows.map(([label,value])=>'<div class="work-row"><span>'+label+'</span><b>'+(value==null?"Unknown":money(value))+'</b></div>').join("")+
    '<p class="work-note">12 months'+(liqUi.stress?' · Rates +'+Number(liqUi.stress)+' pp':'')+
    '. We use the lower of the projected low and cash after buying costs and events. Then we deduct reserves. A gap is the amount needed to keep those reserves intact.</p>'+
    (goals.unresolved?'<button class="link-btn" data-go="plan/goals">Review shared savings</button>':
    '<button class="link-btn" data-go="plan/scenarios" data-go-record="cashFlowForecastPanel">Explore forecast</button>')+'</details>';
}

export function netWorthPageHtml(){
  var today = localDateStr();
  const unconverted = new Set(unconvertedHoldings());
  const assets = unconverted.size ? state.assets.filter(asset => !unconverted.has(asset)) : state.assets;
  var l = netWorthList({ ...state, assets }, toAudAmount, loggedSinceRecorded(today).byRecord);
  var est = estimatesUplift(state, today);
  const everyday = (state.accounts || []).filter(account => account?.id && account.type === "everyday");
  const spotlight = everydayCashHtml(everyday, today);
  if(!l.groups.length && !unconverted.size) return (spotlight ? '<div class="nw-primary">' + spotlight + '</div>' : '') +
    emptyStateHtml("Add an account balance, a holding or a property to see your net worth here.", { go: "accounts", label: "Go to Bank accounts →" }) + hiddenPartsLineHtml();
  var owned = l.groups.filter(function(g){ return g.key !== "debts"; }).reduce(function(s, g){ return s + g.total; }, 0);
  var owed = l.groups.filter(function(g){ return g.key === "debts"; }).reduce(function(s, g){ return s - g.total; }, 0);
  var nw = unconverted.size ? null : totalNetWorthValue();
  var head = '<section class="nw-overview" aria-labelledby="nwOverviewTitle"><div class="nw-head"><div class="nw-current"><h2 id="nwOverviewTitle">Net worth</h2><b>' + (nw == null ? "Incomplete" : money(nw)) + '</b>' +
      (nw != null && est.items.length && Math.abs(est.total) >= 1 ? '<small class="nw-est" title="' + escapeAttr(est.items.map(function(i){ return i.name + ": " + money(i.recorded) + " on record (" + i.from + "), about " + money(i.estimate) + " now"; }).join("\n")) + '">about ' + money(nw + est.total) + ' with estimates for ' + escapeAttr(est.items.map(function(i){ return i.name; }).join(", ")) + '</small>' : '') + '</div>' +
    '</div>';
  var parts = l.groups.filter(function(g){ return g.key !== "debts" && g.total > 0; });
  var pct = function(g){ var p = g.total / owned * 100; return p >= 1 ? Math.round(p) + "%" : "<1%"; };
  // v3.138.0: the bar says what its colours are, under it — not only in each group's dot further down.
  var bar = !unconverted.size && owned > 0 ? '<div class="nw-bar" role="img" aria-label="' + escapeAttr("What you own before loans: " + parts.map(function(g){ return g.label + " " + pct(g); }).join(", ")) + '">' + parts.map(function(g, i){
    return '<span class="series-color-' + i + '" style="width:' + (g.total / owned * 100).toFixed(2) + '%" title="' + escapeAttr(g.label + " " + money(g.total) + (g.key === "property" ? " before loans" : "")) + '"></span>'; }).join("") + '</div>' +
    '<ul class="nw-legend" aria-hidden="true">' + parts.map(function(g, i){ return '<li><i class="nw-dot series-color-' + i + '"></i>' + escapeAttr(g.label) + ' <b>' + pct(g) + '</b></li>'; }).join("") + '</ul>' : '';
  // Each group's dot is its colour in the bar above.
  var shown = l.groups.filter(function(g){ return g.key !== "debts" && g.total > 0; }).map(function(g){ return g.key; });
  // #413: one list, filtered by kind — All, then each group there is. The figures above stay the whole picture.
  if(nwFilter !== "all" && !l.groups.some(function(g){ return g.key === nwFilter; })) nwFilter = "all";
  const showCash = nwFilter === "all" || nwFilter === "cash";
  const shownAccounts = new Set(everyday.map(account => account.link));
  if(!unconverted.size) head += '<details class="nw-breakdown"><summary>Net worth breakdown</summary><dl class="nw-components"><div><dt>Assets</dt><dd>' + money(owned) +
    '</dd></div><div><dt>Debts</dt><dd>' + money(owed) + '</dd></div></dl>' + bar +
    '<button type="button" class="link-btn nw-calculation" data-networth-calculation aria-haspopup="dialog">How net worth is calculated</button></details></section>';
  var chips = l.groups.length > 1 ? '<div class="nw-chips" role="group" aria-label="Show">' + [{ key: "all", label: "All" }].concat(l.groups).map(function(g){
    var on = nwFilter === g.key;
    return '<button type="button" class="nw-chip' + (on ? ' is-on' : '') + '" data-nw-filter="' + escapeAttr(g.key) + '" aria-pressed="' + on + '">' + escapeAttr(g.label) + '</button>';
  }).join("") + '</div>' : '';
  var groups = nwFilter === "all" ? l.groups : l.groups.filter(function(g){ return g.key === nwFilter; });
  const fxWarn = unconverted.size ? '<section class="fx-warn" aria-label="Holdings awaiting conversion"><p><b>Exchange rate needed</b></p>' +
    '<p>These holdings are shown in US dollars. Set the USD to AUD rate to complete net worth and allocation.</p><ul>' +
    [...unconverted].map(asset => '<li>' + escapeAttr(asset.what || asset.symbol || "Holding") + ' · ' +
      escapeAttr(fmtCurrency2For("USD").format(Number(asset.amount))) + '</li>').join("") +
    '</ul><button type="button" class="nw-foot-link" data-go="assets/Shares">Set the rate in Shares <span aria-hidden="true">›</span></button></section>' : "";
  return '<div class="nw-primary">' + (showCash ? spotlight : "") + head + '</div>' + (unconverted.size?"":availableCashHtml()) + allocationsHtml() + fxWarn + chips + '<div class="nw-groups">' + groups.map(function(g){
    const rows = g.key === "cash" && showCash ? g.rows.filter(row => !shownAccounts.has((row.kind === "loan" ? "offset:" : "asset:") + row.id)) : g.rows;
    if(!rows.length) return '<div class="nw-cash-manage">' + footHtml(g) + '</div>';
    var ci = shown.indexOf(g.key);
    var manage = MANAGE[g.key];
    // AC-2: this group's Property total is the full value, before loans — the Allocation fold
    // and "Where your wealth sits" below show equity instead, so the heading says which it is.
    var label = g.key === "property" ? g.label + " (before loans)" : g.key === "cash" && rows.length !== g.rows.length ? "Other cash" : g.label;
    const subtotal = rows.length === g.rows.length ? g.total : rows.reduce((sum, row) => sum + row.value, 0);
    var title = '<span>' + (ci !== -1 ? '<i class="nw-dot series-color-' + ci + '" aria-hidden="true"></i>' : '') + escapeAttr(label) + '</span><b>' + money(subtotal) + '</b>';
    // The accessible name is what shows (WCAG 2.5.3), then where it goes.
    return '<section class="nw-group" id="networth-group-' + g.key + '"><h2>' + (manage ? '<button type="button" class="nw-go" data-go="' + manage + '">' + title +
        '<span class="visually-hidden">, open</span><span class="nw-go-arrow" aria-hidden="true">›</span></button>' : title) + '</h2>' +
      '<ul>' + rows.map(function(r){
      // A home being bought: a way to its Buying card, and a word that it's in progress.
      if(r.buying) return '<li class="nw-buying"><span class="nw-name"><button type="button" class="nw-buy-link" data-go="properties">' + escapeAttr(r.name) + '</button>' +
        '<small><span class="nw-wip">Buying</span> ' + escapeAttr(r.sub + (r.settles ? " · settles " + fmtDate(r.settles, { year: r.settles.slice(0, 4) !== today.slice(0, 4) }) : "")) + '</small></span>' +
        '<b>' + money(r.value) + '</b></li>';
      var record = !r.id ? escapeAttr(r.name) : g.key === "cash" ? cashRecordLink(r) : detailLinkHtml(r.kind, r.id, r.name);
      return '<li><span class="nw-name">' + record + (r.sub ? '<small>' + escapeAttr(r.sub) + '</small>' : '') + '</span><b class="' + (r.value < 0 ? "neg" : "") + '">' + money(r.value) + '</b></li>';
    }).join("") + '</ul>' + footHtml(g) + '</section>';
  }).join("") + "</div>" + hiddenPartsLineHtml();
}
// The kind the list shows, for this visit (not saved): "all" or a group's key.
var nwFilter = "all";
export function setNetWorthFilter(key){ nwFilter = key || "all"; renderNetWorthPage(); }
export function renderNetWorthPage(){
  var el = typeof document !== "undefined" && document.getElementById("netWorthBody");
  if(el) keepUi(() => { el.innerHTML = netWorthPageHtml(); });
}

export function wireNetWorthFigures(){
  document.getElementById("netWorthBody").addEventListener("click", event => {
    const edit=event.target.closest("[data-allocate]");
    if(edit){ reserveEditor(edit.dataset.allocate); return; }
    const button = event.target.closest("[data-networth-calculation]");
    if(!button) return;
    const parts = netWorthComponents();
    const total = totalNetWorthValue(parts);
    const rows = [
      { label:"Cash, investments, super and other assets", value:money(parts.assets) },
      { label:"Property equity and offsets", value:money(parts.property) },
      { label:"Debts outside your property loans", value:money(-parts.debts) }
    ];
    if(parts.movements) rows.push({ label:"Movements since recorded balances", value:money(parts.movements) });
    openFigureDetails(button, { title:"Net worth calculation", value:money(total), label:"Household net worth", rows,
      note:"The total uses recorded account balances and asset values, adjusted for movements logged since those balances." }, [
      { label:"See account balances", run:() => {
        setNetWorthFilter("all");
        const heading = document.querySelector("#netWorthBody .nw-everyday-link, #netWorthBody .nw-group h2 button");
        heading?.focus({ preventScroll:true });
        heading?.scrollIntoView({ block:"center" });
      } }
    ]);
  });
}
