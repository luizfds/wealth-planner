// ---------------- Property money: every dollar for a home or an investment says which property it's for (November 2026) ----------------
//
// A deposit, a building & pest report and a conveyancer's bill could only be one-offs — no line, no property — so a
// home purchase read as tens of thousands of unexplained spending, while the Buying card kept its own list of the same
// costs, ticked Paid by hand. Now a transaction can be for a property:
//   t.forProperty   a purchase in progress (state.purchases) or a property (state.properties) — its id
//   t.forCost       for a purchase: which of its costs it pays — a cost's id, or "deposit"
// An investment's own lines (p.expenses) are linked the usual way (t.linkedExpenseId); one with no line for it is
// forProperty alone. A budget line can be for a property too (line.propertyId): a home's rates or insurance stay
// household spending and wear its chip; a line for an investment is the property's (claimable, claims.js claimProperty).
//
// Property money that isn't a household line — a purchase's deposit and costs, an investment's costs — is kept out of
// spending: it's a property's, not the month's. Pure: the state is passed in; functions that change it return an undo.

import { costAmount, costKind, depositBalance, purchaseInstalments, purchasePaymentTotal, usesLinkedDeposit } from "./purchase.js";

function num(v){ var n = Number(v); return isFinite(n) ? n : 0; }
function lower(s){ return String(s || "").toLowerCase(); }

// Every property a dollar can be for: [{ id, kind: "purchase"|"home"|"investment", name, sub, purchase?, property? }].
export function propertyTargets(st){
  var out = [];
  ((st && st.purchases) || []).forEach(function(p){
    if(!p || !p.id) return;
    out.push({ id: p.id, kind: "purchase", home: p.kind !== "IP", name: p.what || "A purchase",
      sub: (p.kind === "IP" ? "Investment" : "Your home") + " · buying" + (p.settlementDate ? ", settles " + shortDate(p.settlementDate) : ""), purchase: p });
  });
  ((st && st.properties) || []).forEach(function(p){
    if(!p || !p.id || p.soldDate) return;
    var ip = p.kind === "IP";
    out.push({ id: p.id, kind: ip ? "investment" : "home", home: !ip, name: p.what || "A property", sub: ip ? "Investment" : "Your home", property: p });
  });
  return out;
}
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function shortDate(iso){ iso = String(iso || ""); return iso.length >= 10 ? Number(iso.slice(8, 10)) + " " + MONTHS[Number(iso.slice(5, 7)) - 1] : iso; }
export function targetById(st, id){ return id ? propertyTargets(st).find(function(x){ return x.id === id; }) || null : null; }

// A purchase's costs to pick from: the deposit first, then its own costs.
export function purchaseCostChoices(p, includeSettlement = false){
  return [{ id: "deposit", what: "Deposit" }].concat(((p && p.costs) || []).map(function(c){ return { id: c.id, what: c.what || "A cost" }; }),
    includeSettlement ? [{ id: "settlement", what: "Settlement payment" }] : []);
}

export function cashPurchaseCosts(p){
  var lenderCosts = new Set((p.costs || []).filter(c => c.financed || c.withheld).map(c => c.id));
  return purchaseCostChoices(p, true).filter(c => !lenderCosts.has(c.id));
}
export function propertyPurchaseBills(p){
  return (p?.purchaseBills || []).filter(bill => bill && bill.id);
}
export function purchaseBillBalance(st, p, bill, today){
  const paid = purchasePaymentTotal(st.transactions, p.id, bill.id, today);
  const remaining = Math.max(0, Math.round((num(bill.amount) - paid) * 100)) / 100;
  const pending = bill.amount == null || bill.invoicePending === true;
  const schedule = bill.instalments?.length ? purchaseInstalments(bill.instalments, bill.amount, paid,
    costTransactions(st, p.id, bill.id).filter(tx => !today || !tx.date || tx.date <= today)) : null;
  return { paid, remaining, pending, open:pending || remaining > 0, ...(schedule ? {schedule} : {}) };
}

function cents(value){ return Math.round(num(value) * 100); }

export function purchaseBillCostRecord(property, bill){
  const link = bill.costRecord;
  if(link?.type !== "acquisition" && link?.type !== "loan") return null;
  const rows = link.type === "acquisition" ? property.acquisitionCosts : property.loans;
  return (rows || []).find(row => row.id === link.id) || null;
}

export function linkedBorrowingCosts(property, loanId){
  return propertyPurchaseBills(property).reduce((total, bill) => {
    const link = bill.costRecord;
    return link?.type === "loan" && link.id === loanId ? total + cents(link.includedAmount) : total;
  }, 0) / 100;
}

export function purchaseBillCostChoices(property){
  const used = new Set(propertyPurchaseBills(property).filter(bill => bill.costRecord?.type === "acquisition").map(bill => bill.costRecord.id));
  const acquisition = (property.acquisitionCosts || []).filter(row => row.id && !used.has(row.id))
    .map(row => ({ key:"acquisition:" + row.id, type:"acquisition", row, amount:num(row.amount) }));
  const loans = (property.loans || []).filter(row => row.id).map(row => ({
    key:"loan:" + row.id, type:"loan", row, amount:num(row.borrowingCosts),
    available:Math.max(0, cents(row.borrowingCosts) - cents(linkedBorrowingCosts(property, row.id))) / 100
  }));
  return [...acquisition, ...loans, { key:"new", type:"acquisition", row:null, amount:0 }];
}

// Keep the part already counted for this bill so a correction affects only this fee in a combined loan total.
// A rejected update leaves both records as they were.
export function confirmPurchaseBillInvoice(property, bill, amount){
  const row = purchaseBillCostRecord(property, bill);
  const total = cents(amount);
  if(!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(total)) return false;
  if(row && bill.costRecord.type === "loan"){
    const earlier = cents(row.borrowingCosts);
    if(earlier < cents(linkedBorrowingCosts(property, row.id))) return false;
    const next = earlier - cents(bill.costRecord.includedAmount) + total;
    if(!Number.isSafeInteger(next)) return false;
    row.borrowingCosts = next / 100;
    bill.costRecord = { ...bill.costRecord, includedAmount:total / 100 };
  } else if(row) row.amount = total / 100;
  bill.amount = total / 100;
  delete bill.invoicePending;
  return true;
}

export function linkPurchaseBillCost(property, bill, key, includedAmount, genId){
  if(purchaseBillCostRecord(property, bill)) return null;
  const choice = purchaseBillCostChoices(property).find(candidate => candidate.key === key);
  if(!choice) return null;
  const loan = choice.type === "loan";
  if(loan && (!Number.isFinite(includedAmount) || includedAmount < 0 || cents(includedAmount) > cents(choice.available))) return null;
  const row = choice.row || { id:genId("ac"), what:bill.what, amount:bill.invoicePending ? 0 : (bill.amount ?? 0) };
  const field = loan ? "borrowingCosts" : "amount";
  const before = row[field], previousLink = bill.costRecord;
  const link = { type:choice.type, id:row.id, ...(loan ? { includedAmount:cents(includedAmount) / 100 } : {}) };
  bill.costRecord = link;
  if(choice.row && bill.amount != null && !bill.invoicePending && !confirmPurchaseBillInvoice(property, bill, bill.amount)){
    if(previousLink) bill.costRecord = previousLink;
    else delete bill.costRecord;
    return null;
  }
  if(!choice.row) (property.acquisitionCosts ??= []).push(row);
  const savedLink = bill.costRecord, savedAmount = row[field], savedInvoice = bill.amount;
  return function undo(){
    if(bill.costRecord !== savedLink || row[field] !== savedAmount || bill.amount !== savedInvoice) return;
    if(previousLink) bill.costRecord = previousLink;
    else delete bill.costRecord;
    if(!choice.row) property.acquisitionCosts = property.acquisitionCosts.filter(cost => cost !== row);
    else if(before === undefined) delete row[field];
    else row[field] = before;
  };
}

export function propertyPaymentChoices(st, purchasesOnly){
  return propertyTargets(st).filter(x => x.kind === "purchase" || propertyPurchaseBills(x.property).length || (!purchasesOnly && x.kind === "investment"));
}
export function propertyPaymentTarget(st, id, cost, purchasesOnly, allowNew = false){
  var x = targetById(st, id);
  if(x?.kind === "purchase" && ((allowNew && cost === "new") || cashPurchaseCosts(x.purchase).some(c => c.id === cost))) return { type:"purchase", id, cost };
  if(propertyPurchaseBills(x?.property).some(c => c.id === cost)) return { type:"property", id, cost };
  if(!purchasesOnly && x?.kind === "investment" && cost === "other") return { type:"property", id };
  if(!purchasesOnly && x?.kind === "investment" && (x.property.expenses || []).some(l => l.id === cost)) return { type:"property", id, lineId:cost };
  return null;
}

// Which property an investment line belongs to: { lineId: property }.
function ipLineOwners(st){
  var by = {};
  ((st && st.properties) || []).forEach(function(p){ if(p && p.kind === "IP") (p.expenses || []).forEach(function(l){ if(l && l.id) by[l.id] = p; }); });
  return by;
}
// The lines of the household that are for a property (line.propertyId), with the property each names.
function homeLineOwners(st){
  var by = {}, targets = {};
  propertyTargets(st).forEach(function(x){ targets[x.id] = x; });
  ((st && st.shared) || []).forEach(function(l){ if(l && l.id && l.propertyId && targets[l.propertyId]) by[l.id] = targets[l.propertyId]; });
  return by;
}

// What a transaction is for, when it's a property's: { id, name, kind, home, what, capital } or null.
// `capital`: kept out of spending — a purchase's money, or an investment's (its line or none). A household line for a
// home (rates on where you live) is spending, and says which home.
export function propertyOf(t, st, cache){
  if(!t) return null;
  cache = cache || propertyCache(st);
  if(t.forProperty){
    var x = cache.targets[t.forProperty];
    if(!x) return { id: t.forProperty, name: "A property (deleted)", kind: "gone", home: false, what: "", capital: true };
    var what = t.forWhat || "";
    if(x.kind === "purchase") what = t.forCost === "deposit" ? "Deposit" : t.forCost === "settlement" ? "Settlement payment" :
      ((x.purchase.costs || []).find(c => c.id === t.forCost)?.what || "Purchase cost");
    else if(t.forCost && x.property?.purchaseBills?.length) what = propertyPurchaseBills(x.property).find(c => c.id === t.forCost)?.what || what;
    else if(t.linkedExpenseId && cache.ip[t.linkedExpenseId]) what = cache.ip[t.linkedExpenseId].line.what || "";
    else if(!what) what = x.kind === "investment" ? "Other cost" : "";
    // A purchase's money stays the property's after it settles (t.forCost kept), even on a home.
    return { id: x.id, name: x.name, kind: x.kind, home: x.home, what: what, capital: x.kind !== "home" || !!t.forCost };
  }
  if(t.linkedExpenseId && cache.ip[t.linkedExpenseId]){
    var o = cache.ip[t.linkedExpenseId];
    return { id: o.p.id, name: o.p.what || "A property", kind: "investment", home: false, what: o.line.what || "", capital: true };
  }
  if(t.linkedExpenseId && cache.home[t.linkedExpenseId]){
    var h = cache.home[t.linkedExpenseId];
    return { id: h.id, name: h.name, kind: h.kind, home: h.home, what: "", capital: !h.home };
  }
  return null;
}
export function propertyCache(st){
  var targets = {}, ip = {};
  propertyTargets(st).forEach(function(x){ targets[x.id] = x; });
  var owners = ipLineOwners(st);
  Object.keys(owners).forEach(function(id){ ip[id] = { p: owners[id], line: owners[id].expenses.find(function(l){ return l.id === id; }) }; });
  return { targets: targets, ip: ip, home: homeLineOwners(st) };
}
// Property money that isn't the household's spending (a purchase's, an investment's).
export function isPropertyMoney(t, st, cache){ var o = propertyOf(t, st, cache); return !!(o && o.capital); }
// The transactions that are the household's spending: every one but a property's money. What a spending total sums —
// Today's month, Budget, Insights and the reports — so a house deposit isn't read as a month's spending (Transactions'
// own list already leaves it out: cashflowlist.js).
export function spendingTransactions(st){
  var cache = propertyCache(st);
  return ((st && st.transactions) || []).filter(function(t){ return !isPropertyMoney(t, st, cache); });
}

// The transactions that paid a purchase's cost ("deposit" for the deposit): oldest first.
export function costTransactions(st, purchaseId, costId){
  return ((st && st.transactions) || []).filter(function(t){ return t && t.forProperty === purchaseId && t.forCost === costId && num(t.amount) !== 0; })
    .sort(function(a, b){ return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
}

export function canLinkSettlementPayment(st, t, today, cache){
  return !!(t?.id && num(t.amount) > 0 && t.date && t.date <= today && !t.project && !t.trip && !t.splitGroup &&
    !t.forProperty && !isPropertyMoney(t, st, cache));
}
export function settlementPaymentCandidates(st, p, today, expected, search){
  var cache = propertyCache(st);
  var query = lower(search).trim().replace(/[$,]/g, "");
  var date = Date.parse(p.dueDate || p.settlementDate || today);
  var delay = t => Math.abs(Date.parse(t.date) - date);
  return (st.transactions || []).filter(t => canLinkSettlementPayment(st, t, today, cache) &&
    (query ? lower([t.what, t.bankWhat, t.account, t.date, t.amount].join(" ")).includes(query) : delay(t) <= 14 * 86400000))
    .sort((a, b) => (expected == null ? 0 : Math.abs(num(a.amount) - expected) - Math.abs(num(b.amount) - expected)) || delay(a) - delay(b))
    .slice(0, 20);
}
// Add the payments to a copy of the purchase. The expected total stays in place unless actual payments exceed it.
export function purchaseFromTransactions(st, p, today){
  var linked = {}, count = 0, paidByTx = 0;
  ((st && st.transactions) || []).forEach(function(t){
    if(!t || t.forProperty !== p.id || !t.forCost || !num(t.amount) || (today && t.date && t.date > today)) return;
    (linked[t.forCost] = linked[t.forCost] || []).push(t); count++; paidByTx += num(t.amount);
  });
  var deposit = depositBalance(p, linked.deposit, today);
  var settlementPaid = purchasePaymentTotal(linked.settlement, p.id, "settlement", today);
  var copy = Object.assign({}, p, { deposit:deposit.paid, settlementPaid, costs: (p.costs || []).map(function(c){
    var txs = linked[c.id];
    if(!txs || c.withheld || (c.financed && costKind(c) === "loan")) return c;
    var paidCents = Math.max(0, txs.reduce(function(sum, t){ return sum + Math.round(num(t.amount) * 100); }, 0));
    var expectedCents = Math.round(costAmount(p, c) * 100);
    return Object.assign({}, c, {
      amount: Math.max(expectedCents, paidCents) / 100,
      paidAmount: paidCents / 100,
      paid: paidCents > 0 && paidCents >= expectedCents && !c.tbc,
      auto: !!c.auto && paidCents <= expectedCents,
      byTx: txs.length,
      instalmentPayments: c.instalments?.length ? txs : undefined
    });
  }) });
  return { purchase: copy, deposit, linked: linked, count: count, paidByTx: Math.round(paidByTx * 100) / 100 };
}

// Linking: target { type: "line", lineId } | { type: "oneoff" } | { type: "purchase", id, cost } | { type: "property", id, lineId? }.
// cost "new" adds a cost named after the transaction. A cost ticked Paid by hand from an account had its amount taken
// off that account's balance (purchase.js setCostPaid); the bank's own transaction now says it, so it's given back.
// opts.genId(prefix) for a new cost; opts.giveBack(purchase, cost) to put a hand-ticked cost's balance back.
export function linkTransaction(st, t, target, opts){
  opts = opts || {};
  var was = { linkedExpenseId: t.linkedExpenseId, forProperty: t.forProperty, forCost: t.forCost,
    forInstalment:t.forInstalment, forWhat:t.forWhat, category: t.category };
  var undoMore = [];
  delete t.forProperty; delete t.forCost; delete t.forWhat;
  if(target.type === "line"){ t.linkedExpenseId = target.lineId || null; }
  else if(target.type === "oneoff"){ t.linkedExpenseId = null; }
  else if(target.type === "purchase"){
    var p = ((st.purchases) || []).find(function(x){ return x.id === target.id; });
    t.linkedExpenseId = null;
    if(p){
      var cost = target.cost;
      if(cost === "new"){
        var made = { id: opts.genId ? opts.genId("pc") : "pc" + Date.now().toString(36), what: t.what || "A cost", amount: num(t.amount), paid: true, kind: "purchase" };
        p.costs = p.costs || []; p.costs.push(made); cost = made.id;
        undoMore.push(function(){ var i = p.costs.indexOf(made); if(i !== -1) p.costs.splice(i, 1); });
      } else if(cost !== "deposit"){
        var c = (p.costs || []).find(function(x){ return x.id === cost; });
        if(c && num(c.paidTaken) > 0 && opts.giveBack){ var snap = Object.assign({}, c); opts.giveBack(p, c); undoMore.push(function(){ Object.assign(c, snap); }); }
      }
      t.forProperty = p.id; t.forCost = cost;
    }
  } else if(target.type === "property"){
    t.forProperty = target.id;
    t.linkedExpenseId = target.lineId || null;
    if(target.cost) t.forCost = target.cost;
  }
  if(target.instalmentId && t.forCost) t.forInstalment = target.instalmentId;
  else if(!t.forCost || t.forProperty !== was.forProperty || t.forCost !== was.forCost) delete t.forInstalment;
  return function(){
    undoMore.forEach(function(f){ f(); });
    Object.keys(was).forEach(function(k){ if(was[k] === undefined) delete t[k]; else t[k] = was[k]; });
  };
}

// What a link would do, in words, before it's made: [{ mark, text }] and a tone ("info" | "warn" | "plain").
export function linkEffect(st, t, target){
  var amt = "$" + num(t.amount).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var on = shortDate(t.date) + (t.account ? " from " + t.account : "");
  if(target.type === "purchase"){
    var x = targetById(st, target.id);
    if(!x) return { tone: "plain", lines: [] };
    if(target.cost === "new") return { tone: "info", lines: [["+", "Adds “" + (t.what || "this") + "” to the " + x.name + " purchase's costs, paid — " + amt + " on " + on + "."], ["◦", "Not spending: kept out of your budget and this month's figures."]] };
    var choice = purchaseCostChoices(x.purchase).find(function(c){ return c.id === target.cost; }) || { what: "A cost" };
    var already = costTransactions(st, x.id, target.cost).filter(function(o){ return o !== t; });
    var cost = (x.purchase.costs || []).find(c => c.id === target.cost);
    if(target.cost === "settlement") return { tone:"info", lines:[["✓", "Links " + amt + " to settlement on " + x.name + " — " + on + "."],
      ["◦", "Property money stays outside household spending."]] };
    if(target.cost === "deposit"){
      return { tone:"info", lines:[["✓", "Links " + amt + " to the deposit on " + x.name + " — " + on + "."],
        ["◦", usesLinkedDeposit(x.purchase) ? "The held deposit follows the linked payments." : "Buying uses the manual deposit until you switch to linked payments."]] };
    }
    var expected = cost ? Math.round(costAmount(x.purchase, cost) * 100) : 0;
    var partPaid = cost && (cost.tbc || expected > Math.round(num(t.amount) * 100) || num(t.amount) <= 0);
    var lines = already.length
      ? [["!", choice.what + " already has " + already.length + " transaction" + (already.length === 1 ? "" : "s") + " (" + already.map(function(o){ return shortDate(o.date); }).join(", ") + "). Link this too if it's another part of it."]]
      : [["✓", partPaid ? "Applies " + amt + " to " + choice.what + " on the " + x.name + " purchase — " + on + "." :
        "Marks " + choice.what + " paid on the " + x.name + " purchase — " + amt + " on " + on + "."]];
    lines.push(["◦", "Not spending: kept out of your budget and this month's figures."]);
    if(cost && num(cost.paidTaken) > 0) lines.push(["◦", "It was ticked Paid by hand from an account — that's given back, since the bank already has it."]);
    else lines.push(["◦", "No account's balance changes — the bank already has it."]);
    return { tone: already.length ? "warn" : "info", lines: lines };
  }
  if(target.type === "property"){
    var y = targetById(st, target.id);
    if(!y) return { tone: "plain", lines: [] };
    var bill = propertyPurchaseBills(y.property).find(c => c.id === target.cost);
    if(bill) return { tone:"info", lines:[["✓", "Applies " + amt + " to " + bill.what + " for " + y.name + "."],
      ["◦", "The bill and its payment stay with the property."]] };
    if(y.kind === "home") return { tone: "info", lines: [["✓", "For " + y.name + ". Your home's running costs are household spending — pick its budget line (rates, insurance) under Budget line to count it there."]] };
    var line = target.lineId ? (y.property.expenses || []).find(function(l){ return l.id === target.lineId; }) : null;
    return { tone: "info", lines: line
      ? [["✓", "Logged on " + y.name + "'s " + (line.what || "line") + " line."], ["◦", "Counts in the property's year and its rental schedule."], ["◦", "Not in your household budget."]]
      : [["✓", "A cost of " + y.name + " with no line — counted in the property's year."], ["◦", "Not in your household budget."]] };
  }
  if(target.type === "line") return { tone: "info", lines: [["✓", "Counts as spending on the line you pick, this month."]] };
  return { tone: "plain", lines: [["◦", "Spending on no line — kept out of the budget's figures, said apart. For something that isn't a property's: a new fridge, a gift."]] };
}

// ---------------- The app suggests the link ----------------
var PURCHASE_WORDS = [/\bdeposit\b/i, /conveyanc|lawyer|solicitor|legal|settlement agent/i, /building.{0,6}pest|pest.{0,6}inspect|building inspect/i,
  /stamp duty|transfer duty/i, /\blmi\b|mortgage insurance/i, /valuation|valuer/i, /strata (search|report)/i, /settlement|home purchase|house purchase/i];
function addressWords(name){ return lower(name).split(/[^a-z0-9]+/).filter(function(w){ return w.length > 2 && !/^(st|street|rd|road|ave|avenue|dr|drive|the|and|unit|home|house)$/.test(w) && !/^\d+$/.test(w); }); }
function merchantKey(t){ return lower(t.what || "").replace(/[^a-z ]+/g, " ").trim().split(/\s+/).slice(0, 2).join(" "); }
function addDays(iso, n){ var d = new Date(String(iso).slice(0, 10) + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

// Transactions that look like a property's and aren't linked to one: [{ id, t, index, to: target, toName, cost?, costName?, why, now }].
// ok: state.tidyOk — "Not this property" is remembered ("inbox:prop|<tx id>").
export function propertySuggestions(st, today, ok){
  ok = ok || {};
  var cache = propertyCache(st), targets = propertyTargets(st), out = [];
  if(!targets.length) return out;
  var lineName = {};
  ((st.shared) || []).forEach(function(l){ if(l && l.id) lineName[l.id] = l.what || "a line"; });
  // A shop linked to an investment's line before: its next visits probably are too.
  var shopLine = {};
  ((st.transactions) || []).forEach(function(t){ if(t && t.linkedExpenseId && cache.ip[t.linkedExpenseId]){ var k = merchantKey(t); if(k) (shopLine[k] = shopLine[k] || {})[t.linkedExpenseId] = ((shopLine[k] || {})[t.linkedExpenseId] || 0) + 1; } });
  // MO-2: how the merchant is actually filed. A shop filed mostly on household budget lines
  // (rent paid to "Example Realty", car insurance with "Steady Insurance") is not a property
  // cost just because the address shares a word or it was once linked to an IP line — the
  // majority filing is the evidence, and the minority history was flooding the inbox (32 of
  // 35 items on the demo household). A single household filing doesn't block a suggestion;
  // two or more, outnumbering the IP filings, does.
  var merchantFiled = {};
  ((st.transactions) || []).forEach(function(t){
    if(!t || !t.linkedExpenseId) return;
    var k = merchantKey(t);
    if(!k) return;
    var f = merchantFiled[k] || (merchantFiled[k] = { ip: 0, other: 0 });
    if(cache.ip[t.linkedExpenseId]) f.ip++; else f.other++;
  });
  var since = addDays(today, -180);
  ((st.transactions) || []).forEach(function(t, i){
    if(!t || !t.date || t.date < since || t.forProperty || t.project || t.trip || num(t.amount) <= 0) return;
    if(t.linkedExpenseId && (cache.ip[t.linkedExpenseId] || cache.home[t.linkedExpenseId])) return;
    var key = "inbox:prop|" + (t.id || i);
    if(ok[key]) return;
    var filed = merchantFiled[merchantKey(t)];
    if(filed && filed.other >= 2 && filed.other > filed.ip) return;
    var text = (t.what || "") + " " + (t.description || ""), cat = lower(t.category);
    var hit = null;
    targets.forEach(function(x){
      if(hit) return;
      var words = addressWords(x.name);
      var named = words.length && words.some(function(w){ return lower(text).indexOf(w) !== -1; });
      if(x.kind === "purchase"){
        var p = x.purchase, from = p.contractDate ? addDays(p.contractDate, -120) : addDays(today, -180), to = p.settlementDate ? addDays(p.settlementDate, 60) : today;
        if(t.date < from || t.date > to) return;
        var word = PURCHASE_WORDS.find(function(w){ return w.test(text); });
        if(!(named || word || /purchase|buying/.test(cat))) return;
        var cost = guessCost(p, text);
        hit = { to: x, cost: cost, why: named ? "it mentions " + x.name + "." : word ? "“" + (text.match(word) || [""])[0].trim().toLowerCase() + "” reads like a purchase cost, and you're buying " + x.name + "." : "its category says it's for a purchase." };
      } else if(named){
        hit = { to: x, why: "it mentions " + x.name + "." };
      } else if(x.kind === "investment"){
        var seen = shopLine[merchantKey(t)];
        var mine = seen && Object.keys(seen).filter(function(id){ return cache.ip[id].p.id === x.id; }).sort(function(a, b){ return seen[b] - seen[a]; })[0];
        if(mine && seen[mine] >= 2) hit = { to: x, lineId: mine, why: "the same shop was linked to " + x.name + " " + seen[mine] + " times before." };
      }
    });
    if(!hit) return;
    var costName = hit.cost ? (purchaseCostChoices(hit.to.purchase).find(function(c){ return c.id === hit.cost; }) || {}).what : "";
    var lineWhat = hit.lineId ? cache.ip[hit.lineId].line.what : "";
    out.push({ id: key, t: t, index: i, to: hit.to, cost: hit.cost || "", costName: costName || "", lineId: hit.lineId || "", lineWhat: lineWhat || "", why: hit.why,
      now: t.linkedExpenseId ? (lineName[t.linkedExpenseId] || "a budget line") + " line" : "One-off" });
  });
  return out;
}
function guessCost(p, text){
  if(/\bdeposit\b/i.test(text)) return "deposit";
  var costs = p.costs || [];
  var by = function(re){ var c = costs.find(function(c){ return re.test(c.what || ""); }); return c ? c.id : ""; };
  if(/conveyanc|lawyer|solicitor|legal/i.test(text)) return by(/conveyanc|solicitor|legal/i);
  if(/building|pest|inspect/i.test(text)) return by(/building|pest|inspect/i);
  if(/stamp|transfer duty/i.test(text)) return by(/stamp|duty/i);
  if(/lmi|mortgage insurance/i.test(text)) return by(/lmi|mortgage insurance/i);
  if(/valu/i.test(text)) return by(/valu/i);
  return "";
}
// Household lines that read like a property's (rates, strata, home insurance, water, land tax) with more than one
// property they could be for: [{ id, line, home, investment }].
var PROPERTY_LINE = /rates|strata|body corp|land tax|home insurance|building insurance|landlord|water|levy|levies/i;
export function lineSuggestions(st, ok){
  ok = ok || {};
  var t = propertyTargets(st);
  var home = t.find(function(x){ return x.home; }), inv = t.find(function(x){ return x.kind === "investment"; });
  if(!home || t.length < 2) return [];
  return ((st.shared) || []).filter(function(l){ return l && l.id && !l.propertyId && !l.claimProperty && !l.endDate && PROPERTY_LINE.test(l.what || "") && !ok["inbox:propline|" + l.id]; })
    .map(function(l){
      const ownerOccupied = /\b(?:PPOR|owner[- ]occupied)\b/i.test(l.what || "");
      return { id: "inbox:propline|" + l.id, line: l, home: home, investment: ownerOccupied ? null : inv || null };
    });
}

// A budget line for a property. A home's stays the household's; an investment's is the property's — claimable
// (claims.js reads claimProperty). → undo.
export function setLineProperty(st, line, propertyId){
  var was = { propertyId: line.propertyId, claimProperty: line.claimProperty, deductible: line.deductible };
  var x = targetById(st, propertyId);
  if(!propertyId || !x){ delete line.propertyId; if(was.propertyId && line.claimProperty === was.propertyId){ delete line.claimProperty; delete line.deductible; } }
  else {
    line.propertyId = propertyId;
    if(x.kind === "investment"){ line.claimProperty = propertyId; line.deductible = true; }
    else if(line.claimProperty === was.propertyId){ delete line.claimProperty; delete line.deductible; }
  }
  return function(){ ["propertyId", "claimProperty", "deductible"].forEach(function(k){ if(was[k] === undefined) delete line[k]; else line[k] = was[k]; }); };
}

// ---------------- A property's money ----------------
// The financial year so far for a property: its transactions, its lines planned and spent. win: { start, end }.
// → { txs: [{ t, what }], spent, rentIn, lines: [{ id, what, planYear, spent }] }.
export function propertyYear(st, id, win, opts){
  opts = opts || {};
  var cache = propertyCache(st), x = cache.targets[id];
  var txs = ((st.transactions) || []).filter(function(t){ if(!t || !t.date || t.date < win.start || t.date > win.end) return false; var o = propertyOf(t, st, cache); return o && o.id === id; })
    .sort(function(a, b){ return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  var spent = txs.reduce(function(s, t){ return s + num(t.amount); }, 0);
  var lines = [];
  var own = x && x.property && x.kind === "investment" ? (x.property.expenses || []) : [];
  var household = ((st.shared) || []).filter(function(l){ return l && l.propertyId === id; });
  own.concat(household).forEach(function(l){
    var s = txs.filter(function(t){ return t.linkedExpenseId === l.id; }).reduce(function(a, t){ return a + num(t.amount); }, 0);
    lines.push({ id: l.id, what: l.what || "A line", line: l, planYear: opts.planOf ? opts.planOf(l) : 0, spent: Math.round(s * 100) / 100, household: household.indexOf(l) !== -1 });
  });
  var rentIn = ((st.incomeLog) || []).filter(function(r){ return r && r.date >= win.start && r.date <= win.end && String(r.target || "").indexOf(id) !== -1; })
    .reduce(function(s, r){ return s + num(r.amount); }, 0);
  return { txs: txs, spent: Math.round(spent * 100) / 100, rentIn: Math.round(rentIn * 100) / 100, lines: lines };
}

// At settlement: the purchase's costs as its transactions say, for the new property's cost base and the loan's
// borrowing costs; and the transactions that move to the property. → { costBase, rows: [{ what, amount, note }], txs }.
export function settlementCheck(st, p, today){
  var f = purchaseFromTransactions(st, p, today);
  var rows = (f.purchase.costs || []).filter(function(c){ return costKind(c) !== "loan"; }).map(function(c){
    var txs = f.linked[c.id] || [];
    return { what: c.what || "Cost", amount: c.byTx ? costAmount(f.purchase, c) : null, raw: c, note: txs.length ? txs.length + " transaction" + (txs.length === 1 ? "" : "s") + " · " + txs.map(function(t){ return shortDate(t.date); }).join(", ") : c.paid ? "ticked paid" : "no transaction yet" };
  });
  var txs = ((st.transactions) || []).filter(function(t){ return t && t.forProperty === p.id; });
  return { rows: rows, txs: txs, linkedCount: f.count };
}
// After it settles, its transactions are the property's: forProperty points at the new property; the cost stays named.
// purchase: the purchase itself, when it's already left state.purchases (it has, once settlePurchase has run).
export function moveToProperty(st, purchaseId, propertyId, purchase){
  var moved = [];
  var p = purchase || ((st.purchases) || []).find(function(x){ return x.id === purchaseId; });
  ((st.transactions) || []).forEach(function(t){
    if(!t || t.forProperty !== purchaseId) return;
    moved.push({ t: t, what: t.forWhat });
    if(p && !t.forWhat) t.forWhat = (purchaseCostChoices(p, true).find(function(c){ return c.id === t.forCost; }) || {}).what || "";
    t.forProperty = propertyId;
  });
  ((st.shared) || []).forEach(function(l){ if(l && l.propertyId === purchaseId){ moved.push({ l: l }); l.propertyId = propertyId; } });
  return function(){ moved.forEach(function(m){ if(m.t){ m.t.forProperty = purchaseId; if(m.what === undefined) delete m.t.forWhat; else m.t.forWhat = m.what; } if(m.l) m.l.propertyId = purchaseId; }); };
}
