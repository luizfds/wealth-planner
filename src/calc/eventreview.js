import { eventBudget, eventItem, sharedEventForTransaction } from "./projects.js";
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
  const manual=eventPayments(st,event).filter(p => !bank(p) && !p.splitGroup &&
    (!p.accountId || !t.accountId || p.accountId === t.accountId) &&
    (!p.account || !t.account || p.account === t.account) && p.amount <= t.amount && shop(p).length >= 4 &&
    (" "+shop(t)+" ").includes(" "+shop(p)+" ") && eventItem(event,p.eventItemId));
  // Posting delays need stronger evidence than same-day, multi-item receipts.
  const delayed=manual.filter(p=>{
    const days=(Date.parse(t.date)-Date.parse(p.date))/86400000;
    return days>0 && days<=3 && cents(p.amount)===cents(t.amount) && shop(p)===shop(t) &&
      ((p.accountId && p.accountId===t.accountId) || (p.account && p.account===t.account));
  });
  const sameDay=manual.filter(p=>p.date===t.date);
  const candidates=sameDay.filter(p=>t.eventItemId===p.eventItemId || cents(p.amount)>=cents(t.amount)*.85 ||
    sameDay.some(q=>p!==q && cents(q.amount)+cents(p.amount)<=cents(t.amount) && cents(q.amount)+cents(p.amount)>=cents(t.amount)*.95));
  return candidates.concat(delayed).filter(p=>!t.separatePayments?.includes(pairKey(t,p)));
}

// Learn from earlier, deliberate choices only. Never infer the event itself.
export function suggestedItem(st,event,t){
  const key=shop(t);
  if(!event?.items?.length || event.archived || (t.project||t.trip)!==event.id ||
    !t.date || (t.amount==null ? !!t.id || bank(t) : !(t.amount>0)) || t.eventItemId || t.eventGeneral || !canAllocate(st,t) ||
    !/[a-z]{4}/.test(key) || /^(payment|purchase|transfer|eftpos|card|cash|debit|other|unknown)$/.test(key) ||
    overlaps(st,event,t).length) return null;
  const dates=new Set();
  let item;
  for(const p of st.transactions){
    if(!p.date || p.date>=t.date || !(p.amount>0) || p.autoEventItem || p.splitGroup ||
      (p.project||p.trip)!==event.id || shop(p)!==key) continue;
    if(p.eventGeneral) return null;
    if(!p.eventItemId) continue;
    const previous=eventItem(event,p.eventItemId);
    if(!previous || ["wishlist","cancelled"].includes(previous.stage) || (item && item!==previous) || !canAllocate(st,p)) return null;
    item=previous;
    dates.add(p.date);
  }
  return item ? {item,days:dates.size} : null;
}

export function applyImportItem(st,t){
  if(!bank(t) || !(t.project||t.trip)) return false;
  const event=eventBudget(st,t.project||t.trip);
  if(event?.autoItems!==true) return false;
  const suggestion=suggestedItem(st,event,t);
  if(!suggestion || suggestion.days<3) return false;
  t.eventItemId=suggestion.item.id;
  t.autoEventItem=true;
  return true;
}

export function pairKey(t,p){
  return JSON.stringify([t.id,t.date,t.amount,t.eventItemId,p.id,p.amount,p.eventItemId]);
}

export function canAllocate(st,t){
  return !t.splitGroup && !t.refundOf && !t.forProperty && !t.billOccurrence &&
    !sharedEventForTransaction(st,t) && (!t.id || !st.transactions.some(r => r.refundOf === t.id));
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
    delete r.autoEventItem;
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
