// ---------------- A review queue for new transactions (v3.163.0, item 193) ----------------
//
// An imported row was looked at once, on the import screen, and whatever was waved through there
// was never looked at again. Now every imported row (a statement chosen by hand or from the
// Statements folder) lands with `reviewed: false`, and Budget and Transactions say how many are waiting.
// The queue goes one at a time: keep it where it was filed, or change where it goes — and a change
// can teach the import a rule, so next month's statement files that shop the new way by itself.
// Rows saved before this (no `reviewed` field) count as reviewed. Pure: takes and returns plain
// data, writes nothing it isn't handed; components/reviewqueue.js draws it.

import { learnRule, merchantKey } from "./import-rules.js";

// The rows waiting, oldest first — the order they happened in.
export function toReview(transactions, range){
  return (transactions || []).filter(function(t){
    return t && t.reviewed === false && (!range || (t.date >= range.start && t.date <= range.end));
  }).sort(function(a, b){ return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
}

// Keep it as filed.
export function keepTransaction(t){ if(t) t.reviewed = true; return t; }

// File it somewhere else: a budget line (`linkedExpenseId`) or, failing one, a category. A line
// carries its own category, so filing to a line clears the row's own.
export function refileTransaction(t, choice){
  if(!t || !choice) return t;
  t.linkedExpenseId = choice.linkedExpenseId || null;
  t.category = choice.linkedExpenseId ? "" : (choice.category || "");
  t.reviewed = true;
  return t;
}

// "Always do this for <shop>?" — the shop as the rule will match it, or null when the bank's words
// give nothing to match on.
export function ruleOfferFor(t){
  var key = t && merchantKey(t.what || "");
  return key ? { key: key } : null;
}
// Yes: the rule is learnt (or updated) the same way a confirmed import teaches one, and every other
// row from the same shop still waiting in the open queue is filed the same way.
export function applyRuleFromReview(rules, transactions, t, choice, idFactory, range){
  learnRule(rules, t.what || "", choice, idFactory);
  var key = merchantKey(t.what || "");
  var also = 0;
  const refunds=new Set(transactions.filter(r=>r.refundOf).map(r=>r.refundOf));
  toReview(transactions, range).forEach(function(o){
    if(o.splitGroup || o.project || o.trip || o.receipts?.length || o.refundOf || refunds.has(o.id) ||
      o.billOccurrence || o.forProperty || o.transfer || !(o.amount>0)) return;
    if(o === t || merchantKey(o.what || "") !== key) return;
    refileTransaction(o, choice);
    also++;
  });
  return also;
}

// Everything left, kept as filed — "these all look right".
export function keepAll(transactions, range){
  var queue = toReview(transactions, range);
  queue.forEach(keepTransaction);
  return queue.length;
}

// Only suggest rewriting earlier reviewed imports with identical bank wording,
// account and filing. Never recategorise linked purchases or payments in bulk.
export function merchantEvidence(rows,t){
  const key=ruleOfferFor(t)?.key;
  const history=key?rows.filter(r=>r!==t && r.date<=t.date && r.amount>0 && ruleOfferFor(r)?.key===key)
    .sort((a,b)=>b.date.localeCompare(a.date)):[];
  const past=history.filter(r=>r.date<t.date);
  const avg=past.length?past.reduce((n,r)=>n+Number(r.amount),0)/past.length:0;
  const refunds=new Set(rows.filter(r=>r.refundOf).map(r=>r.refundOf));
  const safe=r=>!refunds.has(r.id) && r.amount>0 && !r.project && !r.trip && !r.splitGroup && !r.refundOf && !r.billOccurrence &&
    !r.forProperty && !r.eventItemId && !r.transfer && !r.receipts?.length;
  const eligible=safe(t) && t.account?past.filter(r=>safe(r) && r.reviewed===true && r.id && r.what===t.what &&
    r.account===t.account && (r.linkedExpenseId||"")===(t.linkedExpenseId||"") && (r.category||"")===(t.category||"")):[];
  return {history,eligible,avg,unusual:past.length>=3 && t.amount>avg*2,
    duplicate:history.find(r=>r.date===t.date && r.account===t.account && r.amount===t.amount && !r.splitGroup && !t.splitGroup)};
}

export function removableDuplicate(rows,t){
  const ordinary=r=>r.id && r.account && r.amount>0 && !r.splitGroup && !r.billOccurrence && !r.forProperty &&
    !r.project && !r.trip && !r.eventItemId && !r.refundOf && !r.transfer && !r.receipts?.length &&
    !rows.some(other=>other.refundOf===r.id);
  if(!t || t.reviewed!==false || !ordinary(t)) return null;
  const matches=merchantEvidence(rows,t).history.filter(r=>r.date===t.date && r.account===t.account && r.amount===t.amount);
  const r=matches[0];
  return matches.length===1 && r.id!==t.id && ordinary(r) && r.what===t.what && r.accountId===t.accountId ? r : null;
}
