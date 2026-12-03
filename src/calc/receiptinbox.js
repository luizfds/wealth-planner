import { receiptOwners, normalizeInvoiceReceipts } from "./receipts.js";
import { transactionDisplayName } from "./ledger.js";
import { fmtCurrency2, fmtDate } from "../lib/format.js";

export function receiptHints(merchant, date, amount){
  const parsed = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date) : NaN;
  return {
    merchant:typeof merchant === "string" ? merchant.trim().slice(0, 160) : "",
    date:Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === date ? date : "",
    amount:Number.isFinite(amount) && Number.isSafeInteger(Math.round(amount * 100)) && amount > 0 ? Math.round(amount * 100) / 100 : null
  };
}

export function normalizeReceiptInbox(st){
  const rows = Array.isArray(st.receiptInbox) ? st.receiptInbox : [];
  const seen = new Set();
  // A file already filed on a synced copy has finished its trip through the inbox.
  if(rows.length){
    for(const owner of receiptOwners(st)){
      if(owner.kind === "receipt-inbox") continue;
      for(const ref of owner.refs) if(ref?.id) seen.add(ref.id);
    }
  }
  st.receiptInbox = rows.flatMap(row => {
    const holder = { receipts:row?.receipts };
    normalizeInvoiceReceipts(holder);
    const ref = holder.receipts?.[0];
    if(!ref || seen.has(ref.id)) return [];
    seen.add(ref.id);
    return [{ id:ref.id, name:ref.name, receipts:[ref], ...receiptHints(row.merchant, row.date, row.amount) }];
  });
}

export function receiptFilingTargets(st, lines){
  const targets = [];
  const propertyNames = new Map();
  for(const [key, properties, billLists] of [
    ["purchases", st.purchases, ["costs"]],
    ["properties", st.properties, ["purchaseBills", "purchaseInvoices"]]
  ]){
    for(const property of properties || []){
      if(property.id) propertyNames.set(property.id, property.what);
      for(const list of billLists){
        for(const row of property[list] || []){
          targets.push({ key, row, title:row.what || "Purchase cost", context:property.what || "Property",
            date:"", amount:row.amount, type:"Property bill" });
        }
      }
    }
  }
  for(const row of st.transactions || []){
    if(!row) continue;
    const context = [row.account, propertyNames.get(row.forProperty)].filter(Boolean).join(" · ");
    targets.push({ key:"transactions", row, title:transactionDisplayName(row, lines), context,
      date:row.date, amount:Number(row.amount), type:"Transaction" });
  }
  return targets;
}

const COMMON = new Set(["receipt", "invoice", "scan", "photo", "image", "document", "payment", "paid", "total", "the", "pdf", "jpg", "jpeg", "png", "heic", "webp"]);
function nameWords(text){
  return (String(text || "").normalize("NFKD").toLowerCase().match(/[a-z]{3,}/g) || []).filter(word => !COMMON.has(word));
}

function receiptEvidence(words, candidateWords, hints, candidate){
  const merchant = words.length > 0 && words.every(word => candidateWords.includes(word));
  const amount = hints.amount !== null && Number.isFinite(candidate.amount) &&
    Math.round(hints.amount * 100) === Math.round(candidate.amount * 100);
  const days = Math.abs(Date.parse(hints.date) - Date.parse(candidate.date)) / 86400000;
  const nearDate = days <= 5;
  const score = (merchant ? 4 : 0) + (amount ? 3 : 0) + (nearDate ? 2 : 0) + (days === 0 ? 1 : 0);
  return { merchant, amount, nearDate, score };
}

// Compare individual debits, since a merchant group can contain several visits.
// An explicit date or amount that disagrees rules out a file. The capture date
// can support a merchant match when there is no receipt date.
export function matchBankReceipts(debits, inbox){
  const matches = new Map();
  if(!inbox?.length) return matches;
  const files = inbox.flatMap(entry => {
    const ref = entry?.receipts?.[0];
    if(!ref?.id || entry.id !== ref.id) return [];
    const hints = receiptHints(entry.merchant, entry.date, entry.amount);
    return [{ entry, hints, words:nameWords(hints.merchant || ref.name), added:Date.parse(ref.added) }];
  });
  for(const row of debits){
    if(row.direction !== "debit" || !(row.amount > 0)) continue;
    const candidateWords = nameWords(row.description);
    const ranked = [];
    for(const { entry, hints, words, added } of files){
      const { merchant, amount, nearDate, score } = receiptEvidence(words, candidateWords, hints, row);
      if(hints.amount !== null && !amount || hints.date && !nearDate) continue;
      const capturedNear = !hints.date && Math.abs(Date.parse(row.date) - added) <= 5 * 86400000;
      if((amount && nearDate) || (merchant && (amount || nearDate || capturedNear))) ranked.push({ entry, score });
    }
    if(ranked.length) matches.set(row, ranked.sort((a, b) => b.score - a.score).map(match => match.entry));
  }
  return matches;
}

export function receiptTargetDescription(target){
  return [target.type, target.context, target.date ? fmtDate(target.date, { year:true }) : "",
    Number.isFinite(target.amount) ? fmtCurrency2.format(target.amount) : ""].filter(Boolean).join(" · ");
}

export function findReceiptTargets(targets, ref, hints, query){
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const words = nameWords(hints.merchant || ref.name);
  return targets.flatMap(target => {
    const haystack = [target.title, receiptTargetDescription(target), target.row.what, target.amount, target.date].join(" ").toLowerCase();
    if(terms.length && !terms.every(term => haystack.includes(term))) return [];
    const candidateWords = nameWords([target.title, target.row.what, target.context].filter(Boolean).join(" "));
    const { merchant, amount, nearDate, score } = receiptEvidence(words, candidateWords, hints, target);
    const canSuggest = target.key !== "transactions" || target.amount > 0;
    const suggested = canSuggest && ((merchant && (amount || nearDate || words.length >= 2)) || (amount && nearDate));
    return terms.length || suggested ? [{ target, suggested, score }] : [];
  }).sort((a, b) => b.score - a.score || String(b.target.date).localeCompare(String(a.target.date))).slice(0, 12);
}
