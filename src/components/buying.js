import { restoreFolds } from "../lib/folds.js";
// ---------------- Buying a home (November 2026) — calc/purchase.js ----------------
//
// The owner, part-way through buying a home to live in: the app had nowhere for a purchase that hasn't settled, and
// "+ Add property" made a blank investment property that said it was negatively geared at $0. Now "+ Add property"
// asks what it is (a home or an investment) and whether it's owned or being bought; one being bought gets a Buying
// card here — Today's hero style: the price and the days to settlement, what's paid so far, what's still to find,
// the cash needed at settlement against the cash on hand, and its costs ticked off as they're paid — until "Settled"
// makes it an ordinary property. Listeners: buyingwiring.js.
import { forecastAccountOptions, purchaseCashCheck } from "../calc/dailyforecast.js";
import { propertyEventsHtml } from "./propertymoney.js";
import { state } from "../state.js";
import { purchaseFigures, commonCostsToAdd, payingAccounts, LENDER_SOURCES, loanHoldsFees, nextDepositPayment,
  canCarryPurchaseBill, scheduledPurchaseCosts, separatePurchaseBills } from "../calc/purchase.js";
import { propertiesOffsetTotal } from "../calc/property.js";
import { toAudAmount } from "../calc/engine.js";
import { fmtCurrency0, fmtCompact, fmtDate, localDateStr } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { fieldHtml, pillsHtml, switchHtml } from "../lib/field.js";
import { stackBarHtml } from "../lib/bars.js";
import { keepUi } from "../lib/keepui.js";
import { purchaseFromTransactions, propertySuggestions, shortDate } from "../calc/propertymoney.js";
import { costTransactionsHtml, purchaseInstalmentsHtml, purchasePaymentAmountText } from "./propertymoney.js";
import { purchaseInvoiceFieldHtml } from "./receipts.js";
import { transactionAccount } from "./expenses-lines.js";

var STATES = ["NSW", "VIC", "QLD", "SA", "WA", "TAS", "ACT", "NT"];
function money(n){ return fmtCurrency0.format(Math.round(Number(n) || 0)); }

// What's on hand to settle with: cash accounts and offsets (the emergency fund's measure).
export function cashOnHand(){
  return (state.assets || []).filter(function(a){ return a.category === "Cash"; })
    .reduce(function(s, a){ return s + toAudAmount(a, Number(a.amount) || 0); }, 0) + propertiesOffsetTotal();
}

function settleText(f, p, today){
  if(f.days == null) return "Add the settlement date";
  if(f.days < 0) return "Settlement was " + fmtDate(p.settlementDate) + " — mark it settled";
  if(f.days === 0) return "Settles today";
  return "Settles in " + f.days + " day" + (f.days === 1 ? "" : "s") + " · " + fmtDate(p.settlementDate, today && String(p.settlementDate).slice(0, 4) !== String(today).slice(0, 4) ? { year: true } : undefined);
}

// Which cost rows are open (this visit): a cost just added opens, ready to type its amount.
export var buyUi = { open: {} };

// A cost: one line — what it is, a word on where it stands, its amount — that opens to edit it (November 2026, the
// floating-label style). What it's for decides where it goes at settlement; a loan's cost can be added to the loan
// (the owner's low-deposit fee) instead of paid in cash; an amount can be still to come ("at cost").
function costRowHtml(p, c, fc, autoFigure, accounts, txs){
  var base = "buy-" + p.id + "-" + c.id, fa = function(k){ return { "data-cost-field": k }; };
  var kind = fc.kind, financed = fc.financed, withheld = fc.withheld && !financed;
  var chips = [];
  // November 2026: paid by a transaction — its date and account say so (calc/propertymoney.js).
  var last = txs.slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).at(-1);
  if(autoFigure) chips.push('<span class="bc-chip">Worked out</span>');
  if(financed) chips.push('<span class="bc-chip in">Added to the loan</span>');
  else if(withheld) chips.push('<span class="bc-chip in">Taken from the loan</span>');
  else if(fc.paid && last) chips.push('<span class="bc-chip good">Paid · ' + (txs.length > 1 ? txs.length + ' transactions' : escapeAttr(shortDate(last.date)) + (last.account ? ', ' + escapeAttr(last.account) : '')) + '</span>');
  else if(fc.paidAmount > 0 && last) chips.push('<span class="bc-chip warn">' + purchasePaymentAmountText(fc.paidAmount) + ' paid' +
    (fc.remaining > 0 ? ' · ' + purchasePaymentAmountText(fc.remaining) + ' remaining' : '') + '</span>');
  else if(txs.length) chips.push('<span class="bc-chip">Refunded</span>');
  else if(c.paid) chips.push('<span class="bc-chip good">Paid · no transaction</span>');
  if(c.tbc) chips.push('<span class="bc-chip warn">Amount to come</span>');
  if(fc.unclassified) chips.push('<span class="bc-chip warn">Purchase or loan?</span>');
  if(c.receipts?.length) chips.push('<span class="bc-chip">Invoice attached</span>');
  if(fc.dueDate && canCarryPurchaseBill(fc)) chips.push('<span class="bc-chip">Due ' + escapeAttr(fmtDate(fc.dueDate)) + '</span>');
  var shown = fc.tbc && !(fc.amount > 0) ? "To come" : purchasePaymentAmountText(fc.amount);
  var amount = autoFigure ? "" : (Number(c.amount) || (fc.tbc ? "" : fc.amount) || "");
  // #452: how it's paid — in cash (yours), taken by the lender out of the money it releases, or (a loan's fee) added to
  // the loan and taken straight back. Paid in cash, it can come from an account, off whose balance it goes.
  var paidWith = financed ? "loan" : withheld ? "withheld" : "cash";
  var withOpts = [{ value: "cash", label: "Cash" }, { value: "withheld", label: "Taken from the loan money" }].concat(kind === "loan" ? [{ value: "loan", label: "Added to the loan" }] : []);
  var withHelp = financed ? "Borrowed, then taken back by the lender — in the loan once, not cash you need." + (Number(p.grossLoan) > 0 ? "" : " If the loan amount above already includes it, type that figure in “Lender's approved loan” instead.") :
    withheld ? "The lender keeps it out of the money it releases — not cash you bring." : "Paid by you from cash.";
  var known = accounts.some(function(a){ return a.id === c.paidFrom; });
  var acctOpts = [{ value: "", label: "Not from an account" }].concat(accounts.map(function(a){ return { value: a.id, label: a.name + (a.balance != null ? " · " + money(a.balance) : "") }; }),
    c.paidFrom && !known ? [{ value: c.paidFrom, label: "An account (deleted)" }] : []);
  return '<li><details class="buy-cost' + (fc.paid && !fc.withheld ? ' is-paid' : '') + '" data-buy-cost="' + escapeAttr(c.id) + '"' + (buyUi.open[c.id] ? ' open' : '') + '>' +
    '<summary><span class="bc-name">' + escapeAttr(c.what || "A cost") + (chips.length ? '<small>' + chips.join("") + '</small>' : '') + '</span><b class="bc-amt">' + shown + '</b></summary>' +
    '<div class="bc-edit">' +
      fieldHtml({ id: base + "-what", label: "What it is", box: true, value: c.what || "", attrs: fa("what") }) +
      fieldHtml({ id: base + "-amount", label: "Amount", type: "money", value: amount, placeholder: autoFigure ? String(fc.amount) : "", attrs: fa("amount"),
        help: autoFigure ? "Worked out from the price and state — type an amount to use your own." : last ? "Enter the full invoice total, including amounts already paid." : "" }) +
      switchHtml({ id: base + "-tbc", label: "Amount still to come", sub: "Charged at cost — fill it in when the bill comes", checked: !!c.tbc, attrs: fa("tbc") }) +
      purchaseInvoiceFieldHtml("purchase", p.id, c, true) +
      (!fc.withheld ? fieldHtml({ id:base + "-due", label:"Due date", type:"date", box:true, value:fc.dueDate, attrs:fa("dueDate"),
        help:fc.schedule ? "Due date for any balance outside the instalments." : "Optional. A bill due on a different day from settlement is forecast separately." }) +
        purchaseInstalmentsHtml(base, fc.schedule, fc.tbc || fc.auto ? 0 : fc.amount) : "") +
      pillsHtml({ id: base + "-kind", label: "It's for", name: base + "-kind", value: fc.unclassified ? "" : kind, attrs: fa("kind"), options: [{ value: "purchase", label: "The purchase" }, { value: "loan", label: "The loan" }],
        help: fc.unclassified ? "Its name doesn't say — choose, so it goes to the right place at settlement." : "" }) +
      pillsHtml({ id: base + "-with", label: "Paid with", name: base + "-with", value: paidWith, attrs: fa("paidWith"), options: withOpts, help: withHelp }) +
      (!fc.withheld && (!last || !fc.paid) ? logPaymentButton(c.id) : "") +
      (fc.withheld ? "" : costTransactionsHtml(state, p, c.id) +
        (accounts.length && (!txs.length || ((fc.dueDate || fc.schedule) && canCarryPurchaseBill(fc))) ? fieldHtml({ id: base + "-from", label: txs.length ? "Pay remaining balance from" : "Paid from", type: "select", box: true, value: c.paidFrom || "", options: acctOpts, attrs: fa("paidFrom"),
          help: fc.dueDate || fc.schedule ? "Dated payments appear in this account’s forecast." : "Ticked Paid, it comes off this account's balance; unticked, it goes back." }) : "") +
        (txs.length ? "" : switchHtml({ id: base + "-paid", label: "Paid another way", sub: c.paid ? (c.paidTaken ? money(c.paidTaken) + " taken off the account" : "Counted in what's paid so far — no transaction of yours") : "Paid by the lender or from someone else's account? Tick it.", checked: !!c.paid, attrs: fa("paid") }))) +
      '<button type="button" class="btn btn-danger btn-sm" data-buy-cost-del aria-label="' + escapeAttr("Remove " + (c.what || "cost")) + '">Remove</button>' +
    '</div></details></li>';
}
function logPaymentButton(costId){
  return '<button type="button" class="btn btn-sm" data-buy-log-payment="' + escapeAttr(costId) + '">Log payment</button>';
}

// #452: settlement, line by line — the price, less the deposit, less what the lender releases (its gross less what it
// keeps for fees), plus the costs still to pay yourself: the cash to bring. Then the lender's own figure against the
// purchase's, when it's been typed.
function reconHtml(p, f){
  var row = function(k, v, sub, cls){ return '<div class="recon-row' + (cls ? " " + cls : "") + '"><dt>' + k + (sub ? '<small>' + escapeAttr(sub) + '</small>' : '') + '</dt><dd>' + v + '</dd></div>'; };
  var src = f.lender ? (LENDER_SOURCES.find(function(x){ return x.value === f.lender.source; }) || { label: "letter" }).label.toLowerCase() : "";
  var lenderLine = !f.lender ? '<p class="recon-note">Type the loan amount on the lender\'s letter (under The purchase) to check these against it.</p>'
    : Math.abs(f.lender.variance) < 1 ? '<p class="recon-note is-good">Matches the lender\'s ' + escapeAttr(src) + ': ' + money(f.lender.gross) + '.</p>'
    : '<p class="recon-note is-warn">The lender\'s ' + escapeAttr(src) + ' says <b>' + money(f.lender.gross) + '</b>; the loan and the fees added to it make ' + money(f.lender.own) + ' — ' +
      money(Math.abs(f.lender.variance)) + (f.lender.variance > 0 ? ' more' : ' less') + ' from the lender. Check the loan amount, and which fees are added to it.</p>';
  var spare = f.released > Math.max(0, f.price - f.deposit) ? '<p class="recon-note">The lender releases ' + money(f.released - Math.max(0, f.price - f.deposit)) + ' more than the balance of the price — it goes toward the costs.</p>' : "";
  return '<div class="buy-recon"><div class="fsec">Settlement, line by line</div><dl class="recon">' +
    row("Price", money(f.price)) +
    row("− Deposit paid", money(f.deposit)) +
    row("− What the lender releases", money(f.released), "the loan " + money(f.borrowed) + (f.withheld > 0 ? " less " + money(f.withheld) + " it keeps for fees" : "")) +
    row("+ Costs at settlement", purchasePaymentAmountText(f.costsToPay)) +
    row("= Cash you bring", purchasePaymentAmountText(f.cashAtSettlement), "", "is-total") +
    (f.settlementPaid > 0 ? row("− Settlement payments linked", purchasePaymentAmountText(f.settlementPaid)) +
      row("= Still to bring", purchasePaymentAmountText(f.cashNeeded), "", "is-total") : "") +
  '</dl>' + lenderLine + spare +
  (f.unclassified ? '<p class="recon-note is-warn">' + f.unclassified + ' cost' + (f.unclassified === 1 ? " doesn't" : "s don't") + ' say if it\'s for the purchase or the loan — open it to choose.</p>' : '') + '</div>';
}

const CASH_CHECK_STATUS = {
  undated:"Add the settlement date", past:"Settlement date has passed", outside:"Beyond the 90-day account forecast",
  unassigned:"Choose a paying account", unavailable:"Account forecast unavailable", "no-balance":"Record an account balance"
};

function cashCheckHtml(purchase, check){
  const settle = check.settlement;
  const money = purchasePaymentAmountText;
  const summary = !check.date ? CASH_CHECK_STATUS.undated : check.amount == null ? "Enter the contract price" :
    check.amount === 0 ? "$0 to bring at settlement" :
    settle.balance === null ? (settle.status === "unassigned" ? "Choose a settlement account" : CASH_CHECK_STATUS[settle.status]) :
    settle.balance < 0 ? money(-settle.balance) + " short in " + settle.account.name :
      money(settle.balance) + " left in " + settle.account.name + " after settlement";
  const edit = !check.date ? ["settlementDate", "Add settlement date"] : check.amount == null ? ["price", "Enter contract price"] :
    check.amount > 0 && (settle.status === "unassigned" || settle.status === "unavailable") ? ["settlementAccountId", "Choose settlement account"] : null;
  const groupHtml = group => {
    const rows = group.payments.map(payment => {
      const label = payment.costId ? '<button type="button" class="link-btn" data-buy-cash-cost="' + escapeAttr(payment.costId) + '">' +
        escapeAttr(payment.costName) + '</button>' : payment.eventId ?
        '<button type="button" class="link-btn" data-go="expenses/trips" data-go-record="' + escapeAttr("event-budget-" + payment.eventId) + '">' +
        escapeAttr(payment.what) + '</button>' : escapeAttr(payment.what);
      const note = [payment.dueDate && payment.dueDate < payment.date ? "Overdue since " + fmtDate(payment.dueDate) : "",
        payment.pending && payment.amount ? "Estimate" : ""].filter(Boolean).join(" · ");
      return '<div class="recon-row"><dt>' + label + (note ? '<small>' + escapeAttr(note) + '</small>' : '') +
        '</dt><dd>' + (payment.pending && (payment.kind === "settlement" || !payment.amount) ? 'Amount pending' : money(-payment.amount)) + '</dd></div>';
    });
    const pendingSettlement = group === settle && check.amount == null;
    const balance = pendingSettlement ? "Enter the contract price" : group.balance == null ? CASH_CHECK_STATUS[group.status] : group.balance < 0 ?
      "Move " + money(-group.balance) + " into this account by " + fmtDate(group.date) : money(group.balance) + " projected after that day’s payments";
    const before = group === settle && check.amount > 0 && group.balance !== null ?
      '<p class="recon-note">' + money(Math.round((group.balance + check.amount) * 100) / 100) + ' projected before the settlement payment</p>' : '';
    return '<div class="buy-cash-day"><p class="buy-sub">' + escapeAttr(group.date ? fmtDate(group.date) : "Date needed") +
      '<small>' + escapeAttr(group.account?.name || "No account assigned") + '</small></p><dl class="recon">' + rows.join("") + '</dl>' +
      before + '<p class="recon-note' + (group.balance < 0 ? ' is-warn' : '') + '">' + escapeAttr(balance) + '</p></div>';
  };
  const phases = check.date ? [["before","Before settlement"], ["at","On settlement day"], ["after","After settlement"]] : [["other","Payments"]];
  const timeline = phases.map(([key, title]) => {
    const groups = check.groups.filter(group => group.phase === key);
    return '<section class="buy-cash-phase" data-buy-cash-phase="' + key + '"><h4 class="buy-sub">' + title + '</h4>' +
      (groups.length ? groups.map(groupHtml).join("") : '<p class="recon-note">Nothing scheduled.</p>') + '</section>';
  }).join("");
  const undated = check.undated.map(entry =>
    '<li>' + money(entry.amount) + ' in <button type="button" class="link-btn" data-go="expenses/trips" data-go-record="' +
    escapeAttr("event-budget-" + entry.id) + '">' + escapeAttr(entry.name) + '</button> has no payment date.</li>').join("");
  return '<details id="' + escapeAttr("buy-" + purchase.id + "-cash-check") + '" data-remember-fold data-buy-cash-check class="buy-fold">' +
    '<summary><span>Cash check<small>' + escapeAttr(summary) + '</small></span><span class="buy-fold-edit" aria-hidden="true">View</span></summary>' +
    '<div class="buy-cash-body">' +
    (edit ? '<button type="button" class="btn btn-sm" data-buy-edit="' + edit[0] + '">' + edit[1] + '</button>' : '') +
    (settle.account && settle.status === "no-balance" ? '<button type="button" class="btn btn-sm" data-detail="account" data-detail-id="' +
      escapeAttr(settle.account.id) + '">Open settlement account</button>' : '') +
    timeline +
    (undated ? '<ul class="buy-cash-undated recon-note">' + undated + '</ul>' : '') +
    (check.toConfirm ? '<p class="recon-note is-warn">' + check.toConfirm +
      (check.toConfirm === 1 ? ' cost still needs confirmation.' : ' costs still need confirmation.') + '</p>' : '') +
    '<p class="recon-note">Balances are end-of-day estimates from the account’s 90-day forecast.</p></div></details>';
}

// One purchase's card. `cash` is the cash on hand (cashOnHand()); `today` an ISO date.
export function purchaseCardHtml(p, cash, today){
  today = today || localDateStr();
  // November 2026: the costs as the transactions that paid them say (calc/propertymoney.js) — recorded once.
  var fed = purchaseFromTransactions(state, p, today);
  var stored = p;
  p = fed.purchase;
  var totals = purchaseFigures(p, today, cash);
  var { figures:f } = separatePurchaseBills(totals, scheduledPurchaseCosts(totals, p.settlementDate), true);
  const check = purchaseCashCheck(state, stored, today, { accountOf:transactionAccount });
  var byId = {};
  f.costs.forEach(function(c){ byId[c.id] = c; });
  var name = p.what || "A home";
  // The owner couldn't see how to change the name or the settlement date: the settlement chip opens them at the date,
  // and Edit at the name (both in "The purchase", below).
  var heroSub = '<button type="button" class="buy-settle-btn" data-buy-edit="settlementDate">' + escapeAttr(settleText(f, p, today)) + (f.days == null ? ' <span aria-hidden="true">+</span>' : '') + '</button>';
  var hero = '<div class="buy-hero">' +
    '<div class="buy-hero-top"><span class="buy-k">Buying · ' + (p.kind === "IP" ? "an investment" : "a home") + '</span>' +
      '<button type="button" class="buy-edit-btn" data-buy-edit="what" aria-label="' + escapeAttr("Edit " + name) + '"><svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M13.5 3.5l3 3L7 16H4v-3z"/></svg>Edit</button></div>' +
    '<h3 class="buy-name">' + escapeAttr(name) + '</h3>' +
    '<b class="buy-price">' + (f.price > 0 ? fmtCompact(f.price) : "Price —") + '</b>' + heroSub + '</div>';
  // Where the whole cost comes from: what's paid, what the loan brings, what's still to find.
  var bar = f.totalCost > 0 ? stackBarHtml([
    { label: "Paid so far", value: f.paidSoFar, tone: "good" },
    { label: "The loan", value: f.borrowed, tone: "in" },
    { label: "Still to pay", value: f.cashNeeded + (f.paySeparately || 0), tone: "warn" }
  ], { label: "The whole cost, " + money(f.totalCost), keep: ["Paid so far", "The loan", "Still to pay"] }) : '';
  var covered = f.short === 0;
  const projected = check.amount > 0 ? check.settlement.balance : null;
  const tone = projected !== null ? (projected < 0 ? "is-short" : "is-good") :
    p.settlementAccountId || f.short == null ? "" : covered ? "is-good" : "is-short";
  // What's borrowed when a cost is added to the loan: the loan, what's added, and the two together.
  var borrowedLine = f.financed > 0 ? '<p class="buy-borrowed">Loan ' + money(f.loan) + ' + ' + money(f.financed) + ' added = <b>' + money(f.borrowed) + '</b> borrowed' + (f.lvr != null ? ' · ' + Math.round(f.lvr * 1000) / 10 + '% of the price' : '') + '</p>' : '';
  var tiles = '<div class="buy-tiles">' +
    '<div class="buy-tile"><span>Paid so far</span><b>' + purchasePaymentAmountText(f.paidSoFar) + '</b><small>' + (fed.count ? 'from ' + fed.count + ' of your transactions' : 'deposit ' + money(f.deposit) + ' · costs ' + purchasePaymentAmountText(f.costsPaid)) + '</small></div>' +
    '<div class="buy-tile ' + tone + '"><span>' + (f.settlementPaid > 0 ? "Cash still to bring" : "Cash at settlement") + '</span><b>' + purchasePaymentAmountText(f.cashNeeded) + '</b>' +
      (f.paySeparately ? '<small>' + purchasePaymentAmountText(f.paySeparately) + ' in costs due separately</small>' : '') +
      '<small>' + (f.short == null ? 'the balance and costs due at settlement' : p.settlementAccountId ?
        money(f.cashOnHand) + ' in household cash and offsets today' : covered ? 'covered by ' + money(f.cashOnHand) + ' in cash and offsets' :
        money(f.short) + ' more than the ' + money(f.cashOnHand) + ' in cash and offsets') + '</small></div>' +
  '</div>';
  var id = function(k){ return "buy-" + p.id + "-" + k; };
  var fa = function(k){ return { "data-buy-field": k }; };
  var holds = loanHoldsFees(p);
  // Open while something it needs is missing; its heading says what's inside, so a folded one reads as a way in.
  var fields = '<details class="buy-fold"' + (f.price > 0 && p.settlementDate ? '' : ' open') + '><summary><span>The purchase<small>Name, price, deposit, loan, dates, state</small></span><span class="buy-fold-edit" aria-hidden="true">Edit</span></summary><div class="buy-fields">' +
    fieldHtml({ id: id("what"), label: "Name or address", box: true, wide: true, value: p.what || "", attrs: fa("what") }) +
    fieldHtml({ id: id("kind"), label: "It's", type: "select", box: true, wide: true, value: p.kind === "IP" ? "IP" : "PPOR", options: [{ value: "PPOR", label: "A home to live in" }, { value: "IP", label: "An investment" }], attrs: fa("kind") }) +
    fieldHtml({ id: id("price"), label: "Contract price", type: "money", wide: true, value: p.price, attrs: fa("price") }) +
    fieldHtml({ id: id("deposit"), label: "Deposit paid manually", type: "money", value: stored.deposit, attrs: fa("deposit") }) +
    fieldHtml({ id: id("loanAmount"), label: "Loan amount", type: "money", value: p.loanAmount, attrs: fa("loanAmount") }) +
    '<p class="field-help span2">The deposit is held until settlement, so it counts in net worth. The loan amount is before any fee added to it — add those as costs below.</p>' +
    (holds ? '<p class="field-help span2 buy-loan-warn">This loan amount looks like it already includes ' + escapeAttr(holds.fees.join(", ")) + ' (' + money(holds.amount) + '), also added to the loan below — so it\'s borrowed twice. If it\'s the lender\'s figure, put it in “Lender\'s approved loan” and ' + money(holds.base) + ' here.</p>' : '') +
    fieldHtml({ id: id("grossLoan"), label: "Lender's approved loan", type: "money", value: p.grossLoan || "", attrs: fa("grossLoan"),
      help: "The total on its letter, fees added to the loan included. Optional — it checks the figures below." }) +
    fieldHtml({ id: id("lenderSource"), label: "From its", type: "select", box: true, value: p.lenderSource || "", attrs: fa("lenderSource"),
      options: [{ value: "", label: "Not said" }].concat(LENDER_SOURCES) }) +
    fieldHtml({ id: id("rate"), label: "Loan rate", type: "number", box: true, value: p.rate, unit: "%", attrs: Object.assign({ min: "0", max: "25", step: "0.01", inputmode: "decimal" }, fa("rate")) }) +
    fieldHtml({ id: id("contractDate"), label: "Contract signed", type: "date", box: true, value: p.contractDate || "", attrs: fa("contractDate") }) +
    fieldHtml({ id: id("settlementDate"), label: "Settlement date", type: "date", box: true, value: p.settlementDate || "", attrs: fa("settlementDate") }) +
    fieldHtml({ id: id("settlementAccountId"), label: "Settlement account", type: "select", box: true,
      value: p.settlementAccountId || "", options: forecastAccountOptions(state, p.settlementAccountId),
      attrs: fa("settlementAccountId"), help: "Optional. Include the cash to bring in this account’s 90-day forecast." }) +
    fieldHtml({ id: id("stateCode"), label: "State", type: "select", box: true, value: p.stateCode || "", options: [{ value: "", label: "Not set" }].concat(STATES.map(function(s){ return { value: s, label: s }; })), help: "For stamp duty.", attrs: fa("stateCode") }) +
    fieldHtml({ id: id("firstHome"), label: "First home buyer", type: "select", box: true, value: p.firstHome ? "yes" : "no", options: [{ value: "no", label: "No" }, { value: "yes", label: "Yes" }], attrs: fa("firstHome") }) +
  '</div></details>';
  var autoOn = f.stampDuty != null, accounts = payingAccounts(state);
  var group = function(kind, title){
    var rows = (stored.costs || []).filter(function(c){ return (byId[c.id] || {}).kind === kind; });
    if(!rows.length) return "";
    var total = rows.reduce(function(t, c){ return t + ((byId[c.id] || {}).amount || 0); }, 0);
    return '<div class="bc-group"><div class="fsec">' + title + ' <small class="bc-total">' + money(total) + '</small></div><ul class="buy-cost-list">' +
      rows.map(function(c){ return costRowHtml(p, c, byId[c.id], !!byId[c.id].auto && !(Number(c.amount) > 0) && autoOn, accounts, fed.linked[c.id] || []); }).join("") + '</ul></div>';
  };
  // November 2026 (the Property, Tax and Settings review): paid and still to pay as the bar and the tiles say them — the
  // deposit counts as paid, and still to pay is the cash at settlement (the price's balance with the costs). It said
  // "$509 paid" under a deposit marked Paid and a bar reading "Paid so far $65.5k".
  var said = [purchasePaymentAmountText(f.paidSoFar) + ' paid', purchasePaymentAmountText(f.cashNeeded + (f.paySeparately || 0)) + ' still to pay' + (f.balanceAtSettlement > 0 && totals.costsToPay > 0 ? ' (' + purchasePaymentAmountText(totals.costsToPay) + ' of it costs)' : '')].concat(f.financed ? [money(f.financed) + ' added to the loan'] : [])
    .concat(f.withheld - f.financed > 0.5 ? [money(f.withheld - f.financed) + ' taken from the loan'] : []).concat(f.toConfirm ? [f.toConfirm + ' to confirm'] : []);
  var dep = fed.deposit;
  var depositNote = dep.target && dep.remaining > 0 ? purchasePaymentAmountText(dep.paid) + ' paid · ' + purchasePaymentAmountText(dep.remaining) + ' remaining' :
    dep.paid > 0 ? purchasePaymentAmountText(dep.paid) + ' paid' : 'No deposit paid yet';
  var depositRow = '<div class="bc-group"><div class="fsec">The deposit <small class="bc-total">' + money(dep.paid) + ' held</small></div><ul class="buy-cost-list"><li><details class="buy-cost' + (dep.paid > 0 && !dep.remaining ? ' is-paid' : '') + '" data-buy-cost="deposit"' + (buyUi.open.deposit ? ' open' : '') + '>' +
    '<summary><span class="bc-name">Deposit<small><span class="bc-chip' + (dep.remaining ? ' warn' : dep.paid ? ' good' : '') + '">' +
      depositNote + '</span></small></span><b class="bc-amt">' + purchasePaymentAmountText(dep.target || dep.paid) + '</b></summary>' +
    '<div class="bc-edit">' +
      fieldHtml({ id: id("depositTarget"), label: "Agreed deposit", type: "money", value: stored.depositTarget || "", attrs: fa("depositTarget"),
        help: "The full deposit in the contract, including any instalments." }) +
      switchHtml({ id: id("depositFromTransactions"), label: "Use linked deposit payments", checked: dep.useLinked, attrs: fa("depositFromTransactions"),
        sub: "Linked " + purchasePaymentAmountText(dep.linked) + " · manually entered " + purchasePaymentAmountText(dep.manual) + ". Turn this on when your links include every payment." }) +
      (nextDepositPayment(dep) == null ? "" : logPaymentButton("deposit")) +
      costTransactionsHtml(state, p, "deposit") +
      '<p class="field-help">Net worth shows ' + purchasePaymentAmountText(dep.paid) + ' held until settlement.</p></div></details></li></ul></div>';
  var costs = '<div class="buy-costs"><h4 class="buy-sub">Deposit and costs <small>' + said.join(" · ") + '</small></h4>' +
    depositRow + group("purchase", "For the purchase") + group("loan", "For the loan") +
    '<div class="bc-add"><span class="bc-add-k">Add</span>' + commonCostsToAdd(p).map(function(q){
      return '<button type="button" class="bc-quick" data-buy-cost-quick="' + escapeAttr(q.what) + '">+ ' + escapeAttr(q.what) + '</button>';
    }).join("") + '<button type="button" class="bc-quick" data-buy-cost-add>+ Another</button></div></div>';
  var actions = '<div class="buy-actions">' +
    '<button type="button" class="btn btn-primary" data-buy-settled>Settled — make it a property</button>' +
    '<button type="button" class="btn btn-danger btn-sm" data-buy-remove>Remove</button></div>';
  var funding = bar || borrowedLine ? '<details class="buy-fold buy-funding-fold" data-mobile-fold data-remember-fold open id="' +
    escapeAttr(id("funding")) + '"><summary>How the purchase is funded</summary><div class="buy-funding-body">' + bar + borrowedLine + '</div></details>' : "";
  return '<section id="buying-' + escapeAttr(p.id) + '" tabindex="-1" class="buy-card" data-purchase="' + escapeAttr(p.id) + '" data-part="property" aria-label="' + escapeAttr("Buying " + name) + '">' + hero +
    '<div class="buy-body">' + tiles + cashCheckHtml(stored, check) + suggestBannerHtml(stored, today) + funding + propertyEventsHtml(p.id, state) + fields + '<details class="buy-fold" data-remember-fold id="' + escapeAttr(id('costs')) + '"><summary><span>Deposit and costs<small>' + escapeAttr(said.join(' · ')) + '</small></span></summary>' + costs + '</details><details class="buy-fold" data-remember-fold id="' + escapeAttr(id('more')) + '"><summary>More detail and settlement</summary>' + reconHtml(p, f) + actions + '</details>' + '</div></section>';
}

// The purchase's figures as its transactions say — for the settlement sheet.
export function purchaseCardFigures(p){
  var today = localDateStr();
  return purchaseFigures(purchaseFromTransactions(state, p, today).purchase, today, cashOnHand());
}
// November 2026: a transaction that looks like this purchase's and isn't linked yet — the first, with one tap to link it.
function suggestBannerHtml(p, today){
  var list = propertySuggestions(state, today || localDateStr(), state.tidyOk || {}).filter(function(x){ return x.to.id === p.id; });
  if(!list.length) return "";
  var x = list[0], t = x.t;
  var label = x.cost ? "Link to " + (x.costName || "the cost") : "Link as a new cost";
  return '<div class="buy-suggest" role="group" aria-label="' + escapeAttr(list.length + " transaction" + (list.length === 1 ? " looks" : "s look") + " like this purchase") + '">' +
    '<b>' + list.length + ' transaction' + (list.length === 1 ? ' looks' : 's look') + ' like this purchase</b>' +
    '<span>“' + escapeAttr(t.what || "A transaction") + '” ' + money(t.amount) + ' on ' + escapeAttr(shortDate(t.date)) + (x.costName ? ' — the ' + escapeAttr(x.costName.toLowerCase()) + '?' : '') + '</span>' +
    '<span class="buy-suggest-actions"><button type="button" class="btn btn-sm btn-primary" data-buy-suggest="' + x.index + '" data-buy-suggest-cost="' + escapeAttr(x.cost || "new") + '">' + escapeAttr(label) + '</button>' +
    '<button type="button" class="btn btn-sm btn-ghost" data-buy-suggest-no="' + escapeAttr(x.id) + '">Not this purchase</button></span></div>';
}
export function buyingHtml(purchases, cash, today){
  return (purchases || []).map(function(p){ return purchaseCardHtml(p, cash, today); }).join("");
}

// Replacing the card takes away the field being typed in, and a browser sends that field's own change as it goes —
// which saves, and asks for this redraw again while it's still being drawn. That one waits until this is done.
var drawing = false, again = false;
export function renderBuying(){
  if(drawing){ again = true; return; }
  drawing = true;
  try { keepUi(drawBuying); } finally { drawing = false; }
  if(again){ again = false; renderBuying(); }
}
function drawBuying(){
  var el = typeof document !== "undefined" && document.getElementById("buyingBody");
  if(!el) return;
  var list = state.purchases || [];
  el.hidden = !list.length;
  el.innerHTML = list.length ? '<h2 class="visually-hidden">Buying</h2>' + buyingHtml(list, cashOnHand(), localDateStr()) : "";
  restoreFolds(el);
}

