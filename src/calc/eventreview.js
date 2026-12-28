import { sharedEventForTransaction } from "./projects.js";
import { purchaseAllocations } from "./cashflowlist.js";

const cents = n => Math.round(Number(n)*100);
const shop = t => (t.what || t.bankWhat || "").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const bank = t => !!(t.matched || t.bankWhat || t.reviewed != null);
export function eventPayments(st,event){
  return st.transactions.filter(t => (t.project || t.trip) === event.id && t.id && t.amount > 0);
}

// Evidence only. A repeated merchant can equally be two genuine purchases.
export function overlaps(st,event,t){
  if(!bank(t) || t.splitGroup || !shop(t)) return [];
  const sameDay=eventPayments(st,event).filter(p => !bank(p) && !p.splitGroup && p.date === t.date &&
    (!p.account || !t.account || p.account === t.account) && p.amount <= t.amount && shop(p).length >= 4 &&
    (" "+shop(t)+" ").includes(" "+shop(p)+" ") && p.eventItemId);
  const candidates=sameDay.filter(p=>t.eventItemId===p.eventItemId || cents(p.amount)>=cents(t.amount)*.85 ||
    sameDay.some(q=>p!==q && cents(q.amount)+cents(p.amount)<=cents(t.amount) && cents(q.amount)+cents(p.amount)>=cents(t.amount)*.95));
  return candidates.filter(p=>!t.separatePayments?.includes(pairKey(t,p)));
}

export function pairKey(t,p){
  return JSON.stringify([t.id,t.date,t.amount,t.eventItemId,p.id,p.amount,p.eventItemId]);
}

export function canAllocate(st,t){
  return !t.splitGroup && !t.refundOf && !t.forProperty && !t.billOccurrence &&
    !sharedEventForTransaction(st,t) && !st.transactions.some(r => r.refundOf === t.id);
}

export function allocatePayment(st,event,t,parts,replace){
  if(event.archived || !eventPayments(st,event).includes(t) || !canAllocate(st,t)) return null;
  const ids = new Set(parts.map(p => p.id));
  if(!parts.length || ids.size !== parts.length || parts.some(p => !Number.isSafeInteger(p.cents) || p.cents <= 0 ||
    (p.id && !event.items.some(i => i.id === p.id))) || parts.reduce((sum,p)=>sum+p.cents,0)!==cents(t.amount)) return null;
  const candidates = overlaps(st,event,t);
  if(new Set(replace).size !== replace.length || replace.some(p => !candidates.includes(p) || !canAllocate(st,p) ||
    p.receipts?.length || p.linkedExpenseId !== t.linkedExpenseId && (p.linkedExpenseId || t.linkedExpenseId) ||
    !ids.has(p.eventItemId))) return null;
  for(const part of parts){
    if(replace.filter(r=>r.eventItemId===part.id).reduce((s,r)=>s+cents(r.amount),0)>part.cents) return null;
  }
  const rows = parts.length === 1 ? [{...t}] : purchaseAllocations(t,parts.map(p=>({amount:p.cents/100,linkedExpenseId:t.linkedExpenseId})));
  if(!rows) return null;
  rows.forEach((r,i)=>{
    if(parts[i].id) r.eventItemId = parts[i].id;
    else delete r.eventItemId;
    r.eventGeneral = !parts[i].id;
  });
  return st.transactions.flatMap(r => r===t ? rows : replace.includes(r) ? [] : [r]);
}

export function eventIssues(st){
  return [...st.projects || [],...st.trips || []].flatMap(event=>{
    if(event.archived || !event.items?.length) return [];
    const rows=eventPayments(st,event);
    const duplicates=rows.filter(t=>overlaps(st,event,t).length);
    const general=rows.filter(t=>!t.eventGeneral && !t.eventItemId && canAllocate(st,t) && !duplicates.includes(t));
    if(!duplicates.length && !general.length) return [];
    return [{event,duplicates,general}];
  });
}
