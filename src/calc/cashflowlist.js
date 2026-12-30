import { state, genId } from "../state.js";
import { incomeTargets } from "./received.js";
import { cleanMerchantName } from "./merchantbook.js";
import { eventBudget, eventItem, fileProject, sharedEventForTransaction } from "./projects.js";
import { splitPurchases } from "./splitpurchases.js";
import { attachReceipt, detachReceipt } from "./receipts.js";

// ---------------- One list of money in, out and between accounts (v3.59.0) ----------------
//
// Spending lives in state.transactions, money received in state.incomeLog (kept apart on purpose —
// see calc/received.js), and transfers between the household's own accounts in state.transfers
// (v3.59.0, kept apart for the same reason: moving $500 from everyday to savings isn't spending,
// and every spending total in the app sums state.transactions). This joins the three for display
// and filtering only — nothing here changes what any total counts.
//
// An entry: { kind: "out" | "in" | "transfer", key, date, amount (always positive), label, account,
// toAccount (transfers), category, lineId, person, splitGroup, ref } — `ref` is the index into
// state.transactions for "out", the incomeLog / transfer id otherwise.
export function cashflowEntries(opts){
  opts = opts || {};
  var lines = opts.lines || [];
  var lineById = {};
  lines.forEach(function(l){ if(l.id) lineById[l.id] = l; });
  var accountOf = opts.accountOf || function(t){ return t.account || ""; };
  var categoryOf = opts.categoryOf || function(t){ return t.category || ""; };
  var nameOf = opts.nameOf || function(t){ return t.what || "Transaction"; };
  // November 2026: a property's money (calc/propertymoney.js isPropertyMoney) — a purchase's, an investment's.
  var capitalOf = opts.isPropertyMoney || function(){ return false; };
  var out = [];
  const splits = opts.splits || splitPurchases(state.transactions, accountOf);
  (state.transactions || []).forEach(function(t, i){
    if(!t || !t.date) return;
    var line = t.linkedExpenseId ? lineById[t.linkedExpenseId] : null;
    var amt = Number(t.amount) || 0;
    out.push({ kind: "out", project: t.project || t.trip || "", key: "t:" + (t.id || i), date: t.date, amount: amt, label: nameOf(t), account: accountOf(t),
      category: categoryOf(t), lineId: t.linkedExpenseId || "", person: line ? (line.person || line.deductiblePerson || "") : "",
      splitGroup: t.splitGroup || "", purchaseAmount:splits.get(t.splitGroup)?.amount, purchaseName:splits.get(t.splitGroup)?.what,
      ref: i, refund: amt < 0, property: !!capitalOf(t) });
  });
  var targets = {};
  incomeTargets().forEach(function(t){ targets[t.key] = t; });
  (state.incomeLog || []).forEach(function(r){
    if(!r || !r.date) return;
    var tg = targets[r.target];
    var person = "";
    if(/^net:/.test(r.target || "")) person = r.target.slice(4);
    else if(/^income:/.test(r.target || "")){
      var row = (state.income || []).find(function(x){ return "income:" + x.id === r.target; });
      person = row ? row.person || "" : "";
    }
    out.push({ kind: "in", key: "i:" + r.id, date: r.date, amount: Number(r.amount) || 0, label: r.what ? cleanMerchantName(r.what) : (tg ? tg.label : "Money in"),
      account: r.account || (tg && tg.account) || "", category: "Income", lineId: r.target || "", person: person, splitGroup: "", ref: r.id });
  });
  (state.transfers || []).forEach(function(x){
    if(!x || !x.date || (x.eventRepayment && !x.eventRepayment.bankRow && !x.from && !x.to)) return;
    out.push({ kind: "transfer", project: x.eventRepayment?.eventId, repayment: !!x.eventRepayment, repaymentOut: x.eventRepayment?.from === "household", key: "x:" + x.id, date: x.date, amount: Number(x.amount) || 0, label: x.what || "Transfer",
      account: x.from || "", toAccount: x.to || "", category: "", lineId: "", person: "", splitGroup: "", ref: x.id });
  });
  return out.sort(function(a, b){ return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
}

// f: { direction: "all" | "out" (spending: not a property's) | "in" | "transfer" | "oneoff" | "budget" (spending on a line) | "property", account, category, line, person, text, merchant, and since
// v3.168.0 min / max (the amount's size, so a refund of $40 is "from $30") and from / to (dates,
// inclusive) — a trip arrives as from / to, see calc/txviews.js effectiveFilter }.
// An account filter matches a transfer on either side — it moved money in or out of that account.
const searchText = value=>String(value || "").toLowerCase().normalize("NFD").replace(/\p{M}/gu,"");
const searchWords = value=>value.replace(/[^\p{L}\p{N}]+/gu," ").trim();
export function matchesCashflowText(entry, text){
  const query = searchText(text).trim(), words = searchWords(query);
  const fields=[entry.label,entry.account,entry.purchaseName,entry.date,String(entry.amount ?? "")].map(searchText);
  const terms=query.split(/\s+/);
  return !query || terms.every(term=>fields.some(field=>field.includes(term))) || [entry.label,entry.account,entry.purchaseName].some(value=>{
    const normalized = searchText(value);
    return normalized.includes(query) || (words && searchWords(normalized).includes(words));
  });
}

// Match the original charge for a split purchase, using the same name as the ledger row.
export function matchesCashflowMerchant(entry, name){
  const query = searchWords(searchText(name));
  return !!query && query===searchWords(searchText(entry.purchaseName || entry.label));
}

export function filterEntries(entries, f){
  f = f || {};
  var text = String(f.text || "").trim().toLowerCase();
  var min = f.min === "" || f.min == null ? null : Number(f.min), max = f.max === "" || f.max == null ? null : Number(f.max);
  return entries.filter(function(e){
    if(f.trip && e.project !== f.trip) return false;
    if(f.from && e.date < f.from) return false;
    if(f.to && e.date > f.to) return false;
    if(min != null && !isNaN(min) && Math.abs(e.purchaseAmount ?? e.amount) < min) return false;
    if(max != null && !isNaN(max) && Math.abs(e.purchaseAmount ?? e.amount) > max) return false;
    // November 2026: "oneoff" is spending on no budget line — a home's purchase costs, a one-time repair.
    if(f.direction === "oneoff"){ if(e.kind !== "out" || e.lineId || e.property) return false; }
    else if(f.direction === "budget"){ if(e.kind !== "out" || !e.lineId || e.property) return false; }
    else if(f.direction === "property"){ if(e.kind !== "out" || !e.property) return false; }
    else if(f.direction === "out"){ if(e.kind !== "out" || e.property) return false; }
    else if(f.direction && f.direction !== "all" && e.kind !== f.direction) return false;
    if(f.account && e.account !== f.account && e.toAccount !== f.account) return false;
    if(f.category && e.category !== f.category) return false;
    if(f.line && e.lineId !== f.line) return false;
    if(f.person && e.person !== f.person) return false;
    if(f.merchant && !matchesCashflowMerchant(e,f.merchant)) return false;
    if(text && !matchesCashflowText(e,text)) return false;
    return true;
  });
}

// What each filter can be set to, from the entries themselves — nothing offered that matches nothing.
export function filterChoices(entries){
  var pick = function(fn){
    var seen = {};
    entries.forEach(function(e){ var v = fn(e); if(v) seen[v] = true; });
    return Object.keys(seen).sort(function(a, b){ return a.localeCompare(b); });
  };
  return {
    accounts: pick(function(e){ return e.account; }).concat(pick(function(e){ return e.toAccount; })).filter(function(v, i, a){ return a.indexOf(v) === i; }).sort(),
    categories: pick(function(e){ return e.category; }),
    lines: pick(function(e){ return e.lineId; }),
    people: pick(function(e){ return e.person; })
  };
}

// In, out and net over a set of entries. Transfers are neither — they're shown, never totalled.
export function entryTotals(entries){
  var inn = 0, outt = 0;
  // November 2026: a property's money (a deposit, an investment's repairs) isn't spending either.
  entries.forEach(function(e){ if(e.kind === "in") inn += e.amount; else if(e.kind === "out" && !e.property) outt += e.amount; });
  return { in: Math.round(inn * 100) / 100, out: Math.round(outt * 100) / 100, net: Math.round((inn - outt) * 100) / 100 };
}

// The period in one line (November 2026): what was spent on the budget's lines, what went on no line (a one-off), what
// only moved between your own accounts (never spending), and what came in. → { budget, oneoff, oneoffCount, moved,
// movedCount, in, property (a property's money — never spending), counts: { all, out, budget, oneoff, property, in, transfer } } — counts for the kind chips over the list.
export function periodSummary(entries){
  var r = { budget: 0, oneoff: 0, oneoffCount: 0, property: 0, moved: 0, movedCount: 0, in: 0, counts: { all: 0, out: 0, budget: 0, oneoff: 0, property: 0, in: 0, transfer: 0 } };
  const counted = new Set();
  function count(e, kind){
    if(e.purchaseAmount != null){
      const key = JSON.stringify([e.splitGroup,kind]);
      if(counted.has(key)) return;
      counted.add(key);
    }
    r.counts[kind]++;
  }
  (entries || []).forEach(function(e){
    count(e,"all");
    if(e.kind === "out" && e.property){ r.property += e.amount; count(e,"property"); }
    else if(e.kind === "out"){
      count(e,"out");
      if(e.lineId){ r.budget += e.amount; count(e,"budget"); } else { r.oneoff += e.amount; count(e,"oneoff"); }
    } else if(e.kind === "in"){ r.in += e.amount; r.counts.in++; }
    else if(e.kind === "transfer"){ if(!e.repayment){ r.moved += e.amount; r.movedCount++; } r.counts.transfer++; }
  });
  r.oneoffCount = r.counts.oneoff;
  ["budget", "oneoff", "property", "moved", "in"].forEach(function(k){ r[k] = Math.round(r[k] * 100) / 100; });
  return r;
}

// ---------------- Transfers ----------------
export function addTransfer(t){
  if(!Array.isArray(state.transfers)) state.transfers = [];
  var rec = { id: genId("x"), date: t.date, amount: Math.round((Number(t.amount) || 0) * 100) / 100, from: t.from || "", to: t.to || "", what: t.what || "" };
  state.transfers.push(rec);
  return rec;
}
export function deleteTransfer(id){
  var i = (state.transfers || []).findIndex(function(x){ return x.id === id; });
  if(i === -1) return null;
  return { record: state.transfers.splice(i, 1)[0], index: i };
}

// ---------------- Splits ----------------
// Allocations carry the purchase's identity. Only one holds the original
// receipt, and only the allocation amounts contribute to the budget. parts:
// [{ linkedExpenseId, amount, what?, category? }]. Returns allocations before anything is saved.
export function purchaseAllocations(t, parts, payingAccount){
  if(!t) return null;
  var clean = (parts || []).filter(function(p){ return Number(p.amount); });
  const original = Math.round(Number(t.amount)*100);
  const amounts = clean.map(p=>Math.round(Number(p.amount)*100));
  if(clean.length < 2 || !Number.isSafeInteger(original) ||
    amounts.some(value=>!Number.isSafeInteger(value) || Math.sign(value)!==Math.sign(original)) ||
    amounts.reduce((sum,value)=>sum+value,0)!==original) return null;
  var group = t.splitGroup || t.id || genId("sg");
  const account = payingAccount && (state.accounts || []).find(row=>row.name===payingAccount);
  return clean.map(function(p, i){
    const row = { ...t, id:i===0 && t.id ? t.id : genId("t"), amount:amounts[i]/100, linkedExpenseId:p.linkedExpenseId || null,
      what:p.what ?? t.what, splitGroup:group, splitWhat:t.splitWhat ?? t.what ?? "", category:p.category ?? (p.linkedExpenseId ? "" : t.category || "") };
    if(payingAccount){
      row.account = payingAccount;
      if(account) row.accountId = account.id;
      else delete row.accountId;
    }
    if(i>0) delete row.receipts;
    return row;
  });
}

export function splitTransaction(idx, parts, payingAccount){
  const purchase = state.transactions[idx];
  if(!purchase || sharedEventForTransaction(state, purchase)) return null;
  const made = purchaseAllocations(purchase, parts, payingAccount);
  if(!made) return null;
  state.transactions.splice.apply(state.transactions, [idx, 1].concat(made));
  return made;
}
// Merges a split back into one transaction (the first part's date, account and description).
export function unsplit(group){
  var idxs = [];
  (state.transactions || []).forEach(function(t, i){ if(t.splitGroup === group) idxs.push(i); });
  if(idxs.length < 2) return null;
  var parts = idxs.map(function(i){ return state.transactions[i]; });
  if(parts.some(t => sharedEventForTransaction(state, t))) return null;
  var total = parts.reduce(function(s, t){ return s + (Number(t.amount) || 0); }, 0);
  const receipts = new Map(parts.flatMap(t=>(t.receipts || []).map(ref=>[ref.id,ref])));
  var merged = Object.assign({}, parts[0], { what:parts.find(t=>t.splitWhat)?.splitWhat || parts[0].what,
    amount: Math.round(total * 100) / 100, linkedExpenseId: null });
  if(receipts.size) merged.receipts = [...receipts.values()];
  delete merged.splitGroup;
  delete merged.splitWhat;
  for(var k = idxs.length - 1; k >= 0; k--) state.transactions.splice(idxs[k], 1);
  state.transactions.splice(idxs[0], 0, merged);
  return merged;
}

// Removing one allocation leaves the purchase's files with its remaining rows.
export function retainSplitReceipts(removed, transactions){
  const added = [];
  for(const tx of removed){
    if(!tx.splitGroup || !tx.receipts?.length) continue;
    const holder = transactions.find(row=>row.splitGroup===tx.splitGroup);
    if(!holder) continue;
    for(const ref of tx.receipts){
      if(holder.receipts?.some(other=>other.id===ref.id)) continue;
      attachReceipt(holder,ref);
      added.push({holder,id:ref.id});
    }
  }
  return () => added.forEach(({holder,id})=>detachReceipt(holder,id));
}

// ---------------- Bulk edit ----------------
// Changes with a key present are applied, including "" to clear a line, account or event.
export function bulkEditTransactions(indices, changes){
  var n = 0;
  indices.forEach(function(i){
    var t = state.transactions[i];
    if(!t) return;
    if(changes.eventItemId && !eventItem(eventBudget(state,changes.eventId),changes.eventItemId)) return;
    if("eventId" in changes && !fileProject(state, t, changes.eventId)) return;
    if(changes.eventItemId){
      t.eventItemId=changes.eventItemId;
      delete t.eventGeneral;
      delete t.autoEventItem;
    }
    if("linkedExpenseId" in changes) t.linkedExpenseId = changes.linkedExpenseId || null;
    if("account" in changes) t.account = changes.account || "";
    if("category" in changes) t.category = changes.category || "";
    // Needs or Wants on the purchase itself (Budget → Tidy up); "" goes back to what its line is.
    if("classification" in changes){ if(changes.classification === "Needs" || changes.classification === "Wants") t.classification = changes.classification; else delete t.classification; }
    n++;
  });
  return n;
}
export function bulkDeleteTransactions(indices){
  var removed = indices.filter(i => state.transactions[i] && !sharedEventForTransaction(state, state.transactions[i]))
    .sort(function(a, b){ return b - a; }).map(function(i){ return { index: i, t: state.transactions.splice(i, 1)[0] }; });
  return removed.reverse();
}

// Assign whole cents and put any residual cent(s) in the first parts.
export function purchaseShares(total,count,percent=null){
  const cents=Math.round(total*100);
  if(!Number.isSafeInteger(cents) || !Number.isInteger(count) || count<2 || cents<count) return null;
  if(percent!=null){
    if(count!==2 || !Number.isFinite(percent)) return null;
    const first=Math.round(cents*percent/100);
    return first>0 && first<cents ? [first/100,(cents-first)/100] : null;
  }
  return Array.from({length:count},(_,i)=>(Math.floor(cents/count)+(i<cents%count?1:0))/100);
}
