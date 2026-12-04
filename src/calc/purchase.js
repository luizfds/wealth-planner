// ---------------- A home being bought (November 2026) ----------------
//
// The owner, buying a home to live in: the app had no place for a purchase that hasn't settled — a deposit paid,
// a settlement date to come, costs arriving one by one — so a property was either owned or not there at all. A
// purchase is its own record (state.purchases) until it settles, then becomes an ordinary property in one step
// (settledProperty). Nothing that reads state.properties has to know about a home half-bought.
//
// A purchase: { id, what, kind ("PPOR"|"IP"), price, contractDate, settlementDate, deposit, loanAmount, rate,
//   stateCode, firstHome, depositTarget, depositFromTransactions, depositAssetId, settlementStatementCash, grossLoan, lenderSource,
//   costs: [{ id, what, amount, paid, auto, kind, financed, withheld, tbc, paidFrom, paidTaken, dueDate }] }
// A cost is for the purchase (stamp duty, the conveyancer) or for the loan (the lender's fees, a low-deposit fee or
// LMI) — `kind` — which is where it goes at settlement: the property's acquisition costs, or the loan's borrowing
// costs. A loan cost can be added to the loan instead of paid in cash (`financed`): it's then borrowed, not needed at
// settlement. `tbc`: its amount is still to come ("at cost" until the bill).
//
// #452 (November 2026): the lender's own figures. `grossLoan` is the loan its letter approves — with any fee added to it
// already in it — and `lenderSource` where that figure is from ("estimate", "offer", "approval", "statement"). A cost the
// lender takes out of the money it releases is `withheld`; one added to the loan is withheld too (borrowed, then taken
// straight back), so it is in the gross once and never added again. What the lender releases is the gross less what it
// withholds; the cash to bring is the price less the deposit less that, plus the costs still to pay yourself. A cost
// paid from an account (`paidFrom`, an account id) took `paidTaken` off its balance, given back if it's unticked.
// The deposit is held (by the agent or a solicitor) from exchange to settlement: it is kept as an "Other" asset,
// "Deposit held — <name>", so every net worth figure counts it and nothing else has to (components/buying.js keeps
// it in step). A cost with `auto` is stamp duty worked out from the price, until its amount is typed.
import { calcStampDuty, purchaseCostAmount } from "./property.js";
import { accountBalance, setAccountBalance } from "./accounts.js";

/** @param {any} n */
function num(n){ var v = Number(n); return isFinite(v) ? v : 0; }

// The costs a purchase usually has, to start its list (each can be removed, and any other added).
export function defaultPurchaseCosts(genId){
  return [
    { id: genId("pc"), what: "Stamp duty", amount: 0, paid: false, auto: true, kind: "purchase" },
    { id: genId("pc"), what: "Conveyancer", amount: 0, paid: false, kind: "purchase" },
    { id: genId("pc"), what: "Building & pest inspection", amount: 0, paid: false, kind: "purchase" },
    { id: genId("pc"), what: "Loan fees", amount: 0, paid: false, kind: "loan" }
  ];
}

// One tap to add the usual ones (the owner: a loan offer lists its fees — make them quick to enter), each knowing
// what it's for. Only those not already in the list are offered.
// `like`: the other names the same cost goes by — November 2026: "+ Conveyancer" was offered beside a household's own
// "Conveyancing / Legal Fees", and "+ Transfer registration" beside "Mortgage, transfer and discharge registration".
export var COMMON_PURCHASE_COSTS = [
  { what: "Stamp duty", kind: "purchase", auto: true, like: /stamp|duty/i },
  { what: "Conveyancer", kind: "purchase", like: /convey|solicitor|legal/i },
  { what: "Building & pest inspection", kind: "purchase", like: /building|pest|inspection/i },
  { what: "Transfer registration", kind: "purchase", like: /transfer/i },
  { what: "Loan documentation fee", kind: "loan", like: /documentation|\bdoc(s)? fee/i },
  { what: "Low deposit fee / LMI", kind: "loan", like: /\blmi\b|\bldf\b|low deposit|mortgage insurance/i },
  { what: "Mortgage registration", kind: "loan", like: /mortgage[^,]*regist|mortgage,|regist[^,]*mortgage/i },
  { what: "Settlement fee", kind: "loan", tbc: true, like: /settlement fee/i }
];
export function commonCostsToAdd(p){
  var have = (p.costs || []).map(function(c){ return String(c.what || "").trim(); });
  return COMMON_PURCHASE_COSTS.filter(function(c){
    return !have.some(function(w){ return w.toLowerCase() === c.what.toLowerCase() || c.like.test(w); });
  });
}
// What a cost is for, when it doesn't say: words a lender's fee goes by mean the loan.
var LOAN_WORDS = /loan|lender|lmi|mortgage insurance|low deposit|mortgage reg|valuation|discharge|establishment|settlement fee/i;
var PURCHASE_WORDS = /stamp|duty|convey|solicitor|legal|inspection|pest|building|transfer|strata|search|adjustment|rates|agent|removal|moving|insurance/i;
export function costKind(c){
  if(c && (c.kind === "loan" || c.kind === "purchase")) return c.kind;
  return LOAN_WORDS.test(String((c && c.what) || "")) ? "loan" : "purchase";
}
// A cost nobody has said is for the purchase or the loan, whose name doesn't say either — flagged until it's chosen.
export function costUnclassified(c){
  if(!c || c.kind === "loan" || c.kind === "purchase") return false;
  var w = String(c.what || "");
  return !LOAN_WORDS.test(w) && !PURCHASE_WORDS.test(w);
}
// Where the lender's loan figure is from, most to least sure.
export var LENDER_SOURCES = [
  { value: "estimate", label: "My estimate" },
  { value: "offer", label: "Loan offer" },
  { value: "approval", label: "Formal approval" },
  { value: "statement", label: "Settlement statement" }
];

// Stamp duty for the purchase's state, price and first-home status, or null for a state not modelled.
export function purchaseStampDuty(p){
  if(!p || !p.stateCode || !(num(p.price) > 0)) return null;
  var d = calcStampDuty(p.stateCode, num(p.price), !!p.firstHome);
  return d == null ? null : Math.round(d);
}

// A cost's amount: an auto stamp duty follows the price until one is typed.
export function setPurchaseCostAmount(cost, amount, { confirmed = false } = {}){
  cost.amount = Number(amount) || 0;
  if(!confirmed && !(cost.amount > 0) && (cost.auto || /stamp duty/i.test(cost.what || ""))) cost.auto = true;
  else delete cost.auto;
  if(confirmed || cost.amount > 0) cost.tbc = false;
}

export function costAmount(p, c){
  if(c && c.auto){ var d = purchaseStampDuty(p); if(d != null) return d; }
  return Math.max(0, num(c && c.amount));
}

function dayNumber(iso){
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000 : null;
}

// A loan amount that looks like it already holds a fee marked "Added to the loan" — the lender's letter's figure typed
// where the loan before fees goes, so the fee is borrowed twice and the cash to bring comes out too low. Said only when
// the lender's own figure is empty, the loan isn't a round figure, and taking one fee added to the loan (or all of them)
// off it leaves a round thousand: what a loan before fees usually is. Null otherwise.
// → { base (the loan before fees, it seems), amount (the fees it holds), fees: [names] }
export function loanHoldsFees(p){
  if(!p || num(p.grossLoan) > 0) return null;
  var loan = Math.round(num(p.loanAmount) * 100) / 100;
  if(!(loan > 0) || loan % 1000 === 0) return null;
  var added = (p.costs || []).filter(function(c){ return costKind(c) === "loan" && c.financed && costAmount(p, c) > 0; })
    .map(function(c){ return { what: c.what || "A fee", amount: Math.round(costAmount(p, c) * 100) / 100 }; });
  if(!added.length) return null;
  var tries = [{ amount: added.reduce(function(s, c){ return s + c.amount; }, 0), fees: added.map(function(c){ return c.what; }) }]
    .concat(added.length > 1 ? added.map(function(c){ return { amount: c.amount, fees: [c.what] }; }) : []);
  for(var i = 0; i < tries.length; i++){
    var base = Math.round((loan - tries[i].amount) * 100) / 100;
    if(base > 0 && Math.abs(base - Math.round(base / 1000) * 1000) < 0.5) return { base: Math.round(base / 1000) * 1000, amount: Math.round(tries[i].amount * 100) / 100, fees: tries[i].fees };
  }
  return null;
}

// A scenario's plan set to what's real: the purchase's agreed price, the deposit paid (as the plan's percentage of the
// price) and the rate offered — each only when the purchase has it. The rest of the plan (its term, growth, costs) stays.
export function planFromPurchase(plan, p){
  if(!plan || !p) return plan;
  var price = num(p.price) > 0 ? num(p.price) : num(plan.price);
  if(num(p.price) > 0) plan.price = num(p.price);
  if(num(p.deposit) > 0 && price > 0) plan.depositPct = Math.round(num(p.deposit) / price * 10000) / 100;
  if(num(p.rate) > 0) plan.rate = num(p.rate);
  return plan;
}

// Everything the Buying card says, from the purchase and the cash on hand (cash accounts and offsets).
export function purchaseFigures(p, today, cashOnHand){
  var price = Math.max(0, num(p.price)), deposit = Math.max(0, num(p.deposit)), loan = Math.max(0, num(p.loanAmount));
  var costs = (p.costs || []).map(function(c){
    var kind = costKind(c), financed = kind === "loan" && !!c.financed;
    var amount = costAmount(p, c), withheld = financed || !!c.withheld;
    var paidAmount = withheld ? 0 : c.paidAmount ?? (c.paid ? amount : 0);
    var remaining = withheld ? 0 : Math.max(0, Math.round(amount * 100) - Math.round(paidAmount * 100)) / 100;
    return { id: c.id, what: c.what || "Cost", amount: amount, paid: !!c.paid, paidAmount, remaining, byTx: c.byTx || 0, auto: !!c.auto,
      kind: kind, financed: financed, withheld: withheld, tbc: !!c.tbc, unclassified: costUnclassified(c),
      dueDate: paymentDate(c.dueDate), accountId: c.paidFrom || "",
      schedule: purchaseInstalments(c.instalments, amount, paidAmount, c.instalmentPayments) };
  });
  var sum = function(list){ return list.reduce(function(s, c){ return s + c.amount; }, 0); };
  // Added to the loan: borrowed at settlement, not paid in cash — so neither paid nor still to pay. Taken out of the
  // loan money by the lender: the same, but not borrowed on top.
  var financed = sum(costs.filter(function(c){ return c.financed; }));
  var withheld = sum(costs.filter(function(c){ return c.withheld; }));
  var costsPaid = Math.round(costs.reduce((sum, c) => sum + c.paidAmount, 0) * 100) / 100;
  var costsToPay = Math.round(costs.reduce((sum, c) => sum + c.remaining, 0) * 100) / 100;
  // The lender's gross loan, when its letter's been typed; else the loan and what's added to it.
  var ownGross = loan + financed, lenderGross = Math.max(0, num(p.grossLoan));
  var borrowed = lenderGross > 0 ? lenderGross : ownGross;
  var released = Math.max(0, borrowed - withheld);
  // At settlement: the price less the deposit already paid and what the lender releases, plus the costs still to pay.
  var balanceAtSettlement = Math.max(0, price - deposit - released);
  var cashAtSettlement = Math.round((balanceAtSettlement + costsToPay) * 100) / 100;
  var settlementPaid = Math.max(0, num(p.settlementPaid));
  var cashNeeded = Math.max(0, Math.round((cashAtSettlement - settlementPaid) * 100) / 100);
  var settles = dayNumber(p.settlementDate), now = dayNumber(today);
  var days = settles != null && now != null ? Math.round(settles - now) : null;
  var cash = cashOnHand == null ? null : Math.max(0, num(cashOnHand));
  return {
    price: price, deposit: deposit, loan: loan, costs: costs, costsPaid: costsPaid, costsToPay: costsToPay,
    financed: financed, withheld: withheld, borrowed: borrowed, released: released, toConfirm: costs.filter(function(c){ return c.tbc; }).length,
    unclassified: costs.filter(function(c){ return c.unclassified; }).length,
    // The lender's figure against the purchase's own (loan + what's added to it): null until the lender's is typed.
    lender: lenderGross > 0 ? { gross: lenderGross, own: ownGross, variance: Math.round((lenderGross - ownGross) * 100) / 100, source: p.lenderSource || "" } : null,
    totalCost: price + costsPaid + costsToPay + withheld, balanceAtSettlement: balanceAtSettlement, cashAtSettlement, settlementPaid, cashNeeded,
    cashOnHand: cash, short: cash == null ? null : Math.max(0, cashNeeded - cash),
    lvr: price > 0 ? borrowed / price : null, days: days, stampDuty: purchaseStampDuty(p),
    // Paid so far toward the whole cost: the deposit and the costs paid.
    paidSoFar: deposit + costsPaid + settlementPaid
  };
}

export function canCarryPurchaseBill(cost){
  return !cost.withheld && (cost.remaining > 0 || (cost.tbc && !cost.paid));
}

export function paymentDate(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : "";
}

export function normalisePurchaseInstalments(rows){
  const seen = new Set();
  return (Array.isArray(rows) ? rows : []).flatMap(row => {
    const id = row?.id, dueDate = paymentDate(row?.dueDate), cents = Math.round(Number(row?.amount) * 100);
    if(typeof id !== "string" || !id || seen.has(id) || !dueDate || !Number.isSafeInteger(cents) || cents <= 0) return [];
    seen.add(id);
    return [{ id, dueDate, amount:cents / 100 }];
  }).sort((a,b) => a.dueDate.localeCompare(b.dueDate));
}

export function purchaseInstalments(rows, total, paid, payments = []){
  const instalments = normalisePurchaseInstalments(rows);
  if(!instalments.length) return null;
  const paidById = new Map();
  for(const tx of payments){
    if(!tx.forInstalment) continue;
    paidById.set(tx.forInstalment, (paidById.get(tx.forInstalment) || 0) + Math.round(num(tx.amount) * 100));
  }
  const invoice = Math.max(0, Math.round(num(total) * 100));
  const applied = Math.min(invoice, Math.max(0, Math.round(num(paid) * 100)));
  const plannedTotal = instalments.reduce((sum,row)=>sum + Math.round(row.amount * 100),0);
  let available = invoice, unassigned = applied;
  // Reserve explicitly matched payments before distributing ordinary payments by due date.
  const allocations = instalments.map(row => {
    const planned = Math.min(available, Math.round(row.amount * 100));
    const assigned = Math.min(planned, unassigned, Math.max(0, paidById.get(row.id) || 0));
    available -= planned;
    unassigned -= assigned;
    return { row, planned, assigned };
  });
  let scheduled = 0;
  const entries = allocations.map(({row, planned, assigned}) => {
    const ordinary = Math.min(unassigned, planned - assigned);
    unassigned -= ordinary;
    const remaining = planned - assigned - ordinary;
    scheduled += remaining;
    return { ...row, remaining:remaining / 100 };
  });
  return { entries, unscheduled:(invoice - applied - scheduled) / 100, excess:Math.max(0, plannedTotal - invoice) / 100 };
}

// A single due date covers any balance outside the instalment schedule.
export function purchaseDuePayments(cost){
  const entries = (cost.schedule?.entries || []).filter(row => row.remaining > 0)
    .map(row => ({ instalmentId:row.id, dueDate:row.dueDate, remaining:row.remaining }));
  const remaining = cost.schedule?.unscheduled ?? cost.remaining;
  if(remaining > 0 || cost.tbc) entries.push({ instalmentId:"", dueDate:cost.dueDate || "", remaining });
  return entries.sort((a,b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"));
}

export function separateBuyingPayments(cost, settlementDate){
  if(!canCarryPurchaseBill(cost)) return [];
  return purchaseDuePayments(cost).filter(row => row.dueDate && (row.instalmentId || row.dueDate !== settlementDate));
}

export function scheduledPurchaseCosts(figures, settlementDate){
  const settlement = paymentDate(settlementDate);
  const choices = new Map();
  for(const cost of figures.costs || []){
    if(!cost.id) continue;
    const payments = separateBuyingPayments(cost, settlement);
    if(payments.length) choices.set(cost.id, { dueDate:cost.dueDate, accountId:cost.accountId,
      scheduledAmount:payments.reduce((sum, row) => sum + row.remaining, 0) });
  }
  return choices;
}

export function separatePurchaseBills(figures, selections = new Map(), forecastOnly = false){
  var separate = 0;
  var bills = [];
  for(const c of figures.costs || []){
    const choice = selections.get(c.id);
    if(!choice || !canCarryPurchaseBill(c)) continue;
    separate += Math.round((forecastOnly ? choice.scheduledAmount ?? c.remaining : c.remaining) * 100);
    bills.push({ id:c.id, what:c.what, amount:c.tbc && !c.remaining ? null : c.amount,
      ...(c.tbc ? { invoicePending:true } : {}),
      dueDate:choice.dueDate || "", accountId:choice.accountId || "" });
  }
  if(!bills.length) return { bills, figures };
  var cashAtSettlement = (Math.round(figures.cashAtSettlement * 100) - separate) / 100;
  var cashNeeded = Math.max(0, Math.round((cashAtSettlement - figures.settlementPaid) * 100)) / 100;
  return { bills, figures:{ ...figures, cashAtSettlement, cashNeeded, paySeparately:separate / 100,
    short:figures.cashOnHand == null ? null : Math.max(0, Math.round((cashNeeded - figures.cashOnHand) * 100) / 100),
    unpricedSeparateBills:bills.filter(bill => bill.amount == null).length,
    costsToPay:(Math.round(figures.costsToPay * 100) - separate) / 100 } };
}

// The property it becomes once it has settled: its value and purchase price the price, bought on the settlement
// date, its costs the acquisition costs, and the loan drawn from that day.
export function settledProperty(p, today, genId, bills = []){
  var price = Math.max(0, num(p.price)), on = p.settlementDate || today;
  var ip = p.kind === "IP";
  // The purchase's costs are the property's acquisition costs; the loan's are its borrowing costs, and the ones added
  // to the loan are in its balance from the first day.
  const carried = new Map(bills.map(bill => [bill.id, { ...bill }]));
  const purchaseInvoices = [];
  var costs = (p.costs || []).map(function(c){
    var kind = costKind(c);
    const what = c.what || "Cost", amount = Math.round(costAmount(p, c) * 100) / 100;
    const bill = carried.get(c.id);
    if(bill && c.instalments?.length) bill.instalments = normalisePurchaseInstalments(c.instalments);
    if(c.id && c.receipts?.length){
      const receipts = c.receipts.map(ref => ({ ...ref }));
      if(bill){
        bill.receipts = receipts;
        if(bill.instalments?.length && c.invoiceMatch) bill.invoiceMatch = { ...c.invoiceMatch };
      }
      else purchaseInvoices.push({ id:c.id, what, amount:c.tbc && !amount ? null : amount, receipts });
    }
    return { id:c.id, what, amount, kind, financed:kind === "loan" && !!c.financed };
  });
  var loanCosts = costs.filter(function(c){ return c.kind === "loan"; });
  var financed = loanCosts.filter(function(c){ return c.financed; }).reduce(function(s, c){ return s + c.amount; }, 0);
  var borrowing = loanCosts.reduce(function(s, c){ return s + c.amount; }, 0);
  // The lender's gross when it's been typed (a fee added to the loan is in it already), else the loan and what's added.
  var loan = num(p.grossLoan) > 0 ? num(p.grossLoan) : Math.max(0, num(p.loanAmount)) + financed;
  var loanRow = { id: genId("loan"), what: "Home loan", balance: loan, rate: num(p.rate), termYears: 30, repaymentType: "PI", settlementDate: on };
  if(borrowing > 0) loanRow.borrowingCosts = Math.round(borrowing * 100) / 100;
  const id = genId("p");
  const acquisitionCosts = [];
  for(const cost of costs){
    const bill = carried.get(cost.id);
    if(cost.kind === "purchase" && (cost.amount > 0 || bill)){
      const row = { id:genId("ac"), what:cost.what, amount:cost.amount };
      acquisitionCosts.push(row);
      if(bill) bill.costRecord = { type:"acquisition", id:row.id };
    }
    if(bill && cost.kind === "loan" && loan > 0){
      bill.costRecord = { type:"loan", id:loanRow.id, includedAmount:cost.amount };
    }
  }
  return {
    id, what: p.what || "Home", kind: ip ? "IP" : "PPOR", value: price, purchasePrice: price || null, purchaseDate: on,
    acquisitionCosts,
    ...(carried.size ? { purchaseBills:[...carried.values()] } : {}),
    ...(purchaseInvoices.length ? { purchaseInvoices } : {}),
    history: price > 0 ? [{ date: on, value: price }] : [], ownership: {}, state: p.stateCode || "",
    pmFee: ip ? { percent: 6, flat: 5.5 } : { percent: 0, flat: 0 }, incomePaidFreq: "Monthly",
    loans: loan > 0 ? [loanRow] : [],
    income: [], expenses: []
  };
}

// A scenario's purchase plan (state.purchase[scenario]) as a new purchase's starting figures — its price, deposit,
// rate, state, first-home status and its own cost estimates, each still to pay (the owner had one in a scenario).
export function purchaseFromPlan(plan, genId){
  if(!plan) return {};
  var price = Math.max(0, num(plan.price)), pct = num(plan.depositPct);
  var deposit = price > 0 && pct > 0 ? Math.round(price * pct / 100) : 0;
  var costs = [{ id: genId("pc"), what: "Stamp duty", amount: 0, paid: false, auto: true }].concat((plan.otherCosts || []).map(function(c){
    return { id: genId("pc"), what: c.what || "Cost", amount: Math.round(purchaseCostAmount(c, plan, price)), paid: false };
  }).filter(function(c){ return c.amount > 0; }));
  return { price: price || "", deposit: deposit || "", loanAmount: price > 0 && deposit ? Math.max(0, price - deposit) : "",
    rate: num(plan.rate) || "", stateCode: plan.state || "", firstHome: !!plan.firstHomeBuyer, costs: costs };
}

// The scenarios with a purchase plan, to start a purchase from: [{ name, plan }].
export function purchasePlans(st){
  var plans = (st && st.purchase) || {};
  return Object.keys(plans).filter(function(name){ var c = plans[name]; return c && c.enabled && num(c.price) > 0; })
    .map(function(name){ return { name: name, plan: plans[name] }; });
}

// ---- Changing the household (pure: `st` is the state, changed in place; the caller commits) ----

export function usesLinkedDeposit(p){
  return p.depositFromTransactions ?? !(num(p.deposit) > 0);
}
export function purchasePaymentTotal(transactions, id, cost, today){
  var cents = (transactions || []).reduce((sum, t) => t?.forProperty === id && t.forCost === cost && (!today || !t.date || t.date <= today) ?
    sum + Math.round(num(t.amount) * 100) : sum, 0);
  return Math.max(0, cents) / 100;
}
export function depositBalance(p, transactions, today){
  var linked = purchasePaymentTotal(transactions, p.id, "deposit", today);
  var manual = Math.max(0, num(p.deposit));
  var useLinked = usesLinkedDeposit(p);
  var paid = useLinked ? linked : manual;
  var target = Math.max(0, num(p.depositTarget));
  return { manual, linked, useLinked, paid, target, remaining:Math.max(0, Math.round((target - paid) * 100) / 100) };
}
// null means there is no instalment to offer. Zero opens a blank amount when the target is unknown.
export function nextDepositPayment(balance){
  if(balance.target > 0){
    var recorded = !balance.useLinked && balance.remaining > 0 ? Math.max(balance.manual, balance.linked) : balance.linked;
    return Math.max(0, Math.round((balance.target - recorded) * 100) / 100) || null;
  }
  if(balance.useLinked) return 0;
  return balance.linked > 0 ? null : balance.manual;
}

// The deposit is held from exchange to settlement as an on-ledger asset.
export function syncDepositAsset(st, p, genId, today){
  st.assets = st.assets || [];
  var i = p.depositAssetId ? st.assets.findIndex(function(a){ return a && a.id === p.depositAssetId; }) : -1;
  var amount = usesLinkedDeposit(p) ? purchasePaymentTotal(st.transactions, p.id, "deposit", today) : Math.max(0, num(p.deposit));
  if(!(amount > 0)){
    var changed = i !== -1 || !!p.depositAssetId;
    if(i !== -1) st.assets.splice(i, 1);
    delete p.depositAssetId;
    return changed;
  }
  var what = "Deposit held — " + (p.what || "a home");
  if(i === -1){
    p.depositAssetId = p.depositAssetId || genId("dep");
    st.assets.push({ id: p.depositAssetId, what: what, category: "Other", amount: amount, history: [], depositFor: p.id });
    return true;
  }
  var asset = st.assets[i];
  if(asset.what === what && asset.amount === amount) return false;
  asset.what = what;
  asset.amount = amount;
  return true;
}
export function syncLinkedPurchaseDeposits(st, genId, today){
  var changed = false;
  for(const p of st.purchases || []){
    if(p?.id && usesLinkedDeposit(p) && syncDepositAsset(st, p, genId, today)) changed = true;
  }
  return changed;
}

export function addPurchase(st, fields, genId){
  var p = Object.assign({ id: genId("buy"), what: "", kind: "PPOR", price: "", deposit: "", loanAmount: "", rate: "", contractDate: "", settlementDate: "", stateCode: "", firstHome: false }, fields || {});
  if(!Array.isArray(p.costs) || !p.costs.length) p.costs = defaultPurchaseCosts(genId);
  st.purchases = st.purchases || [];
  st.purchases.push(p);
  syncDepositAsset(st, p, genId);
  return p;
}

// It settles: an ordinary property in its place, and the deposit's no longer held apart.
export function settlePurchase(st, p, today, genId, bills = []){
  var prop = settledProperty(p, today, genId, bills);
  if(p.settlementStatementCash != null && p.settlementStatementCash !== ""){
    Object.assign(prop, { settlementStatementCash:p.settlementStatementCash });
  }
  removePurchase(st, p);
  st.properties = st.properties || [];
  st.properties.push(prop);
  return prop;
}

export function removePurchase(st, p){
  st.assets = (st.assets || []).filter(function(a){ return !(a && p.depositAssetId && a.id === p.depositAssetId); });
  st.purchases = (st.purchases || []).filter(function(x){ return x !== p && x.id !== p.id; });
}

// #452: a cost paid from an account takes its amount off that account's balance (as a balance update, not spending —
// buying a home isn't a month's spending); unticked, or paid from another account, it's given back first.
export function setCostPaid(st, p, c, paid, accountId, today){
  var giveBack = function(){
    if(!(Number(c.paidTaken) > 0) || !c.paidFrom) return;
    var was = (st.accounts || []).find(function(a){ return a.id === c.paidFrom; });
    var b = was && accountBalance(was).balance;
    if(was && b != null) setAccountBalance(was, b + Number(c.paidTaken), today);
    delete c.paidTaken;
  };
  if(accountId !== undefined && accountId !== c.paidFrom){ giveBack(); if(accountId) c.paidFrom = accountId; else delete c.paidFrom; }
  if(!paid) giveBack();
  c.paid = !!paid;
  if(c.paid && c.paidFrom && !(Number(c.paidTaken) > 0)){
    var acct = (st.accounts || []).find(function(a){ return a.id === c.paidFrom; });
    var bal = acct && accountBalance(acct).balance, amount = costAmount(p, c);
    if(acct && bal != null && amount > 0){ setAccountBalance(acct, bal - amount, today); c.paidTaken = amount; }
  }
  return c;
}
// The accounts a cost can be paid from: money held (everyday, savings, offset), each with its balance.
export function payingAccounts(st){
  return (st.accounts || []).filter(function(a){ return a && a.id && ["everyday", "savings", "offset"].indexOf(a.type) !== -1; })
    .map(function(a){ return { id: a.id, name: a.name || "Account", balance: accountBalance(a).balance }; });
}
