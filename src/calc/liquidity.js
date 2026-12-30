// ---------------- Cash, month by month, through a settlement (#454, November 2026) ----------------
//
// The 12-month cash flow forecast (calc/cashflow.js) says what each month adds or takes; this carries a balance through
// it — starting from the cash and offsets held today — and puts each home being bought in its settlement month: the
// cash to bring (calc/purchase.js — the price less the deposit already paid, less what the lender releases net of the
// fees it keeps, plus the costs still to pay; so the deposit, the lender's deductions, the duty and the fees each land
// exactly once), then the new loan's repayments from the month after. A rate rise (+1% or +2%) is added to every loan,
// the new one included. It says the lowest balance and when, what of today's cash is set aside for settlement (not
// emergency money), and which months fall under the emergency reserve — and only says there's a shortfall when the
// balance actually goes below nothing. What it assumes and what's missing are listed, never filled in as $0.
import { eventItem, itemSpending, projectRemaining } from "./projects.js";
import { paymentDate, purchaseDuePayments, purchaseFigures, scheduledPurchaseCosts, separateBuyingPayments, separatePurchaseBills } from "./purchase.js";
import { calcRepaymentMonthly } from "./property.js";
import { eventBudgetTransactions } from "./eventsplits.js";
import { accountById, accountByName } from "./accountlinks.js";
import { propertyPurchaseBills, purchaseBillBalance, purchaseFromTransactions } from "./propertymoney.js";

/** @param {any} v */
function num(v){ var n = Number(v); return isFinite(n) ? n : 0; }
function r2(n){ return Math.round(n * 100) / 100; }
function ym(iso){ var m = /^(\d{4})-(\d{2})/.exec(String(iso || "")); return m ? { year: +m[1], month: +m[2] } : null; }
function idx(start, at){ return (at.year - start.year) * 12 + (at.month - start.month); }
function paymentRemaining(item, spentByItem){ return r2(Math.max(0, Number(item.budget) - (spentByItem.get(item.id) || 0) / 100)); }
function itemMonth(item){
  var at = ym(paymentDate(item.paymentDate));
  return at && at.month >= 1 && at.month <= 12 ? at : null;
}

function unscheduledAmount(project,linked,spent,scheduled){
  if(!project.itemsOnly && !(project.items || []).some(item=>item.stage)){
    return r2(Math.max(0,projectRemaining(project,linked)-scheduled));
  }
  const outstanding=(project.items || []).reduce((sum,item)=>sum+
    (["wishlist","cancelled"].includes(item.stage)?0:paymentRemaining(item,spent)),0);
  const wishlist=(project.items || []).reduce((sum,item)=>sum+
    (["wishlist","cancelled"].includes(item.stage)?paymentRemaining(item,spent):0),0);
  const amount=project.itemsOnly ? outstanding : Math.max(outstanding,projectRemaining(project,linked)-wishlist);
  return r2(Math.max(0,amount-scheduled));
}

export function projectPaymentOptions(project, transactions){
  const linked = transactions.filter(tx => tx.project === project.id);
  const spent = itemSpending(project, linked);
  let scheduled = 0;
  const choices = (project.items || []).flatMap(item => {
    const amount = paymentRemaining(item, spent);
    if(["wishlist","cancelled"].includes(item.stage) || !(amount > 0)) return [];
    if(itemMonth(item)) scheduled += amount;
    return [{ id:item.id, name:item.name, amount }];
  });
  const rest = unscheduledAmount(project,linked,spent,scheduled);
  if(rest) choices.push({ id:"", name:"Remaining event budget", amount:rest });
  return choices;
}

function projectWithPaymentDate(project, itemId, date){
  return itemId
    ? { ...project, items:(project.items || []).map(item => item.id === itemId ? { ...item, paymentDate:date } : item) }
    : { ...project, month:date.slice(0, 7) };
}

// A hypothetical payment uses any remaining budget without a dated payment
// first. It adds cash outflow for any excess and leaves the other items alone.
function projectWithOneOffPayment(project, date, amount, accountId, unscheduled){
  const budget = r2(num(project.budget) + Math.max(0, amount - unscheduled));
  const payment = { id:Symbol("one-off payment"), name:"One-off payment", budget:amount, paymentDate:date, paymentAccountId:accountId };
  return { ...project, budget, items:[...(project.items || []), payment] };
}

export function compareProjectPaymentDates(o, projectId, itemId, dates, oneOff = null){
  const project = (o.projects || []).find(p => p.id === projectId);
  if(!project || project.archived || dates.length !== 2 || !o.months.length || o.startCash == null) return null;
  const choices = projectPaymentOptions(project, eventBudgetTransactions(o, project));
  if(!oneOff && !choices.some(choice => choice.id === itemId)) return null;
  if(oneOff && (!Number.isFinite(oneOff.amount) || !(r2(oneOff.amount) > 0))) return null;
  const unscheduled = choices.find(choice => choice.id === "")?.amount || 0;
  const start = o.months[0];
  const indices = dates.map(date => paymentDate(date) && date >= o.today ? idx(start, ym(date)) : -1);
  if(indices.some(i => i < 0 || i >= o.months.length)) return null;
  return dates.map((date, i) => {
    const moved = oneOff ? projectWithOneOffPayment(project, date, r2(oneOff.amount), oneOff.accountId, unscheduled) :
      projectWithPaymentDate(project, itemId, date);
    const forecast = liquidityForecast({ ...o, projects:o.projects.map(p => p === project ? moved : p) });
    return { date, project:moved, atPayment:forecast.months[indices[i]].balance, lowest:forecast.lowest, missing:forecast.missing };
  });
}

// Keep cost and cash separate. The linked rows settle the item at the
// household's share. An actual future bank movement is carried at its full
// amount, and past movements are already part of the starting balance.
export function eventPaymentSchedule(st, project, today){
  const linked = eventBudgetTransactions(st, project).filter(tx => tx.project === project.id);
  const spent = itemSpending(project, linked);
  const dated = [];
  let scheduled = 0;
  for(const item of project.archived ? [] : project.items || []){
    const date = paymentDate(item.paymentDate);
    const amount = paymentRemaining(item, spent);
    if(!date || !amount || ["wishlist","cancelled"].includes(item.stage)) continue;
    scheduled += amount;
    dated.push({ date, amount: -amount, accountId: item.paymentAccountId,
      what: project.name + " · " + item.name, eventId: project.id, itemId: item.id, kind: "event" });
  }
  for(const tx of st.transactions || []){
    if(!today || tx.project !== project.id || tx.date <= today || !paymentDate(tx.date)) continue;
    const item = eventItem(project, tx.eventItemId);
    const amount = r2(num(tx.amount));
    if(!item || !amount) continue;
    const account = accountByName(tx.account, st) || accountById(tx.accountId, st);
    dated.push({ date: tx.date, amount: -amount, accountId: account?.id, transactionId: tx.id,
      what: project.name + " · " + item.name + " (recorded)", eventId: project.id, kind: "event" });
  }
  return { dated, rest: project.archived ? 0 : unscheduledAmount(project,linked,spent,scheduled) };
}

// Buying and both forecasts use the logged costs that have been paid through
// today. The account is optional because some settlements use several accounts.
export function settlementCommitments(st, today){
  if(!st.purchases?.length) return [];
  return (st.purchases || []).map(purchase => {
    const totals = purchaseFigures(purchaseFromTransactions(st, purchase, today).purchase, today, null);
    const date = paymentDate(purchase.settlementDate);
    const scheduled = scheduledPurchaseCosts(totals, date);
    const { figures } = separatePurchaseBills(totals, scheduled, true);
    const name = purchase.what || "The home being bought";
    const payments = totals.costs.filter(cost => scheduled.has(cost.id)).flatMap(cost => separateBuyingPayments(cost, date).map(row => ({
      date:row.dueDate < today ? today : row.dueDate, dueDate:row.dueDate, amount:row.remaining ? -row.remaining : 0,
      accountId:cost.accountId, purchaseId:purchase.id, costId:cost.id, costName:cost.what, pending:cost.tbc, kind:"purchase-bill",
      what:name + " · " + cost.what
    })));
    return { purchase, figures, date, payments,
      what: name + " settles — cash to bring", name, amount: -r2(figures.cashNeeded),
      accountId: purchase.settlementAccountId, purchaseId: purchase.id, kind: "settlement" };
  });
}

export function purchaseBillCommitments(st, today){
  return (st.properties || []).flatMap(p => propertyPurchaseBills(p).flatMap(bill => {
    const balance = purchaseBillBalance(st, p, bill, today);
    if(!balance.open) return [];
    return purchaseDuePayments({ ...balance, dueDate:paymentDate(bill.dueDate), tbc:balance.pending }).map(row => ({
      date:row.dueDate && row.dueDate < today ? today : row.dueDate,
      ...(row.instalmentId ? { dueDate:row.dueDate } : {}),
      amount:row.remaining ? -row.remaining : 0, pending:balance.pending, accountId:bill.accountId, propertyId:p.id,
      kind:"purchase-bill", what:(p.what || "Property") + " · " + bill.what
    }));
  }));
}

function projectCashEntries(st, project, today, start, missing){
  const { dated, rest } = eventPaymentSchedule(st, project, today);
  const entries = dated.map(entry => ({ ...entry, index: Math.max(0, idx(start, ym(entry.date))) }));
  const fallback = ym(project.month);
  if(rest && fallback && fallback.month >= 1 && fallback.month <= 12){
    const index = idx(start, fallback);
    if(index >= 0 || dated.length || project.itemsOnly || project.items?.some(item=>item.stage==="committed")) entries.push({ index: Math.max(0, index), eventId: project.id,
      what: project.name + (dated.length ? " · remaining budget" : ""), amount: -rest });
  }else if(rest && (project.itemsOnly || (project.items || []).some(item => item.paymentDate || item.stage==="committed"))){
    missing.push(project.name + " has remaining spending with no forecast month.");
  }
  return entries;
}

export function purchaseRepaymentEstimate(commitment, rateIncrease = 0){
  const rate = num(commitment.purchase.rate);
  const balance = commitment.figures.borrowed;
  return balance > 0 && rate > 0 ? r2(calcRepaymentMonthly(balance, rate + rateIncrease, 30, "PI")) : null;
}

// o: { months: [{ year, month, net, items }] (monthlyCashFlowForecast), startCash (null when there's no balance to start
// from), purchases, loans: [{ balance, rate }] (today's loans), stressPct (0, 1, 2), reserveTarget, today }
export function liquidityForecast(o){
  o = o || {};
  var months = o.months || [], stress = num(o.stressPct), today = o.today || "";
  var assumptions = [], missing = [];
  if(!months.length) return { months: [], lowest: null, events: [], assumptions: assumptions, missing: ["Add income and expenses for a month-by-month forecast."] };
  var start = { year: months[0].year, month: months[0].month };
  var known = o.startCash != null;
  if(!known) missing.push("No cash or offset balance recorded — the months below start from $0, so read the changes, not the balances.");
  // A rate rise costs about the balance × the rise a year on every loan (interest only — a repayment that's fixed
  // stays fixed until it resets, so this is the most it adds). The balance is net of any offset: the
  // baseline forecast already charges interest on the net balance (loanInterestMonthly), so the
  // increment from a rise is the net balance × the rise — pricing it on the gross balance (PL-2)
  // overstated the IP loan's extra interest by $45 a month on the demo household.
  var loanStress = stress > 0 ? (o.loans || []).reduce(function(s, l){ return s + Math.max(0, num(l.balance) - num(l.offsetBalance)) * stress / 100 / 12; }, 0) : 0;
  if(stress > 0) assumptions.push("Rates " + stress + "% higher on every loan from this month: about $" + Math.round(loanStress).toLocaleString("en-AU") + " a month more on today's loans.");

  // Each purchase: its settlement month, the cash to bring, and the new loan's repayment after it.
  var events = [];
  const settlements = settlementCommitments(o, today);
  settlements.forEach(function(commitment){
    var p = commitment.purchase, f = commitment.figures, at = ym(commitment.date), name = commitment.name;
    if(!at){ missing.push(name + " has no settlement date, so its cash to bring isn't placed in a month."); return; }
    var i = idx(start, at);
    if(i < 0 || i >= months.length){ if(i >= months.length) assumptions.push(name + " settles after these 12 months."); return; }
    var rate = num(p.rate) + stress;
    var repay = purchaseRepaymentEstimate(commitment, stress);
    if(f.borrowed > 0 && repay == null) missing.push(name + " has no loan rate, so its repayments aren't counted.");
    events.push({ index: i, date: commitment.date, purchaseId: p.id, what: name, cashToBring: r2(f.cashNeeded), repayment: repay == null ? 0 : r2(repay), loan: f.borrowed, toConfirm: f.toConfirm, unclassified: f.unclassified });
    if(f.toConfirm) assumptions.push(name + ": " + f.toConfirm + " cost" + (f.toConfirm === 1 ? " is" : "s are") + " still to come. The forecast uses the amounts entered so far.");
    if(repay != null) assumptions.push(name + ": a 30-year principal-and-interest loan of $" + Math.round(f.borrowed).toLocaleString("en-AU") + " at " + r2(rate) + "% from the month after settlement.");
    if(months.some(month => month.purchaseMortgages?.includes(p.id))){
      assumptions.push(name + ": uses your linked mortgage budget line in the months it is active.");
    }
    assumptions.push(name + ": anything that stops at settlement (rent you pay now, say) carries on unless its budget line has an end date.");
  });

  var projectEntries = new Map();
  (o.projects || []).forEach(function(project){
    projectCashEntries(o, project, today, start, missing).forEach(function(entry){
      if(!projectEntries.has(entry.index)) projectEntries.set(entry.index, []);
      projectEntries.get(entry.index).push(entry);
    });
  });
  let scheduledBuyingCash = 0;
  for(const entry of settlements.flatMap(settlement => settlement.payments).concat(purchaseBillCommitments(o, today))){
    if(entry.pending && !entry.amount) missing.push(entry.what + " needs a confirmed invoice total.");
    const due = ym(entry.date);
    if(!due){ missing.push(entry.what + " needs a due date for the forecast."); continue; }
    if(!entry.amount) continue;
    const i = Math.max(0, idx(start, due));
    if(i >= months.length) continue;
    if(entry.purchaseId) scheduledBuyingCash -= entry.amount;
    if(entry.pending) assumptions.push(entry.what + " is forecast at the estimated balance until the invoice is confirmed.");
    if(!projectEntries.has(i)) projectEntries.set(i, []);
    projectEntries.get(i).push(entry);
  }

  var bal = known ? num(o.startCash) : 0, out = [], lowest = { balance: bal, index: -1 };
  months.forEach(function(m, i){
    var flow = num(m.net) - loanStress, lines = [];
    events.forEach(function(e){
      if(e.index === i){ flow -= e.cashToBring; lines.push({ what: e.what + " settles — cash to bring", amount: -e.cashToBring }); }
      if(i > e.index && e.repayment > 0 && !m.purchaseMortgages?.includes(e.purchaseId)){
        flow -= e.repayment;
        if(i === e.index + 1 || months[i - 1].purchaseMortgages?.includes(e.purchaseId)){
          lines.push({ what: e.what + " — loan repayment", amount: -e.repayment });
        }
      }
    });
    var payments = projectEntries.get(i) || [];
    payments.forEach(function(entry){
      flow += entry.amount;
      lines.push({ what: entry.what, amount: entry.amount });
    });
    bal = r2(bal + flow);
    out.push({ year: m.year, month: m.month, net: r2(flow), balance: bal, items: (m.items || []).concat(lines), payments: payments });
    if(bal < lowest.balance) lowest = { balance: bal, index: i };
  });

  // Cash already spoken for: what each settlement in these months needs is set aside, not emergency money.
  var earmarked = r2(events.reduce(function(s, e){ return s + e.cashToBring; }, scheduledBuyingCash));
  var reserveTarget = o.reserveTarget == null ? null : num(o.reserveTarget);
  var available = known ? r2(num(o.startCash) - earmarked) : null;
  var under = reserveTarget > 0 ? out.filter(function(m){ return m.balance < reserveTarget; }).length : 0;
  return {
    months: out, events: events, earmarked: earmarked, available: available, reserveTarget: reserveTarget, monthsUnderReserve: under,
    lowest: { balance: lowest.balance, year: lowest.index < 0 ? start.year : out[lowest.index].year, month: lowest.index < 0 ? start.month : out[lowest.index].month, now: lowest.index < 0 },
    // Said only when the balance actually goes below nothing, and only from a real starting balance.
    shortfall: known && lowest.balance < 0 ? r2(-lowest.balance) : 0,
    startCash: known ? r2(num(o.startCash)) : null, assumptions: assumptions, missing: missing
  };
}

// The forecast low already reflects scheduled payments. Compare it with the
// cash held back today instead of taking the same bills off the low twice.
export function allocationRoom(f, goals){
  const payments=(f.months || []).flatMap(m=>m.payments || []);
  const events=r2(payments.reduce((sum,p)=>sum+(p.eventId ? Math.max(0,-p.amount) : 0),0));
  const unknown=!!(goals.unresolved || f.missing?.length || f.events?.some(e=>e.toConfirm || e.unclassified) ||
    !Number.isFinite(f.available) || !Number.isFinite(f.lowest?.balance) || !Number.isFinite(f.reserveTarget));
  // Only user-designated reservations overlap. Protect any excess independently.
  const overlap=unknown?0:r2(Math.min(goals.emergency||0,f.reserveTarget)+
    Math.min(goals.settlement||0,(f.events||[]).reduce((s,e)=>s+Math.max(0,e.cashToBring||0),0)));
  const minimum=unknown ? null : r2(Math.min(f.lowest.balance,f.available-events)-goals.total+overlap);
  return { events, minimum, ...(overlap?{overlap}:{}), room:unknown ? null : r2(minimum-f.reserveTarget) };
}
