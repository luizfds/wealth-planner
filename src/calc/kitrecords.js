import { commonExposures, portfolioPerformance, portfolioWeights } from "./investments.js";
import { eventBudgetTransactions } from "./eventsplits.js";
import { eventBudgetItems } from "./projects.js";
import { cashReservations } from "./savegoals.js";
import { confirmedCardRepayments } from "./cardstatement.js";
import { state } from "../state.js";
import { eventIssues, eventPayments } from "./eventreview.js";
import { computePersonTax } from "./tax.js";
import { periodsOf } from "./ledger.js";
import { fmtCurrency2, fmtDate } from "../lib/format.js";

const money=v=>fmtCurrency2.format(v);
export function duplicateGroups(rows){
  const groups=new Map();
  for(const t of rows){
    if(!t.id || !t.date || !(t.amount>0) || t.splitGroup || !t.what?.trim()) continue;
    const key=JSON.stringify([t.date,Math.round(t.amount*100),t.what.toLowerCase().trim(),t.accountId || t.account || ""]);
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(t);
  }
  return [...groups.values()].filter(g=>g.length>1);
}

export function recordReply(question,today){
  if(/\b(concentrat\w*|overlap\w*|largest holding)\b/i.test(question) && /\b(shares?|etfs?|portfolio|holdings?|investments?)\b/i.test(question)){
    const portfolio=portfolioPerformance(state.assets);
    const weights=portfolioWeights(portfolio);
    const common=commonExposures(portfolio,state.assets);
    if(common.length && /overlap/i.test(question)) return {title:"Calculated · Shared fund holdings",
      detail:"Based on supplied fund weights only. Unlisted exposures and direct shares are excluded.",
      rows:common.slice(0,6).map(g=>({label:g.name+" · "+[...g.sources].join(", "),value:money(g.value)})),source:{kind:"portfolio"}};
    return {title:"Calculated · Portfolio concentration",
      detail:weights.length?"Share of recorded investment value by holding. I can’t determine overlap inside ETFs without their underlying holdings.":"No positive share values recorded.",
      rows:weights.slice(0,6).map(r=>({label:r.name,value:(100*r.share).toFixed(1)+"%"})),source:{kind:"portfolio"}};
  }
  if(/\b(reserved|earmarked|set aside)\b/i.test(question) && /\bgoals?\b/i.test(question)){
    const goals=cashReservations();
    return {title:"Calculated · Savings reservations",detail:goals.unresolved?"Check overlapping goal reservations before allocating more.":money(goals.total)+" explicitly reserved. Tracking an entire balance alone does not reserve it.",
      source:{kind:"savingsGoals"}};
  }
  if(/\b(committed|commitments|wishlist|ordered)\b/i.test(question) && !/\b(log|add|record)\b/i.test(question)){
    const active=state.projects.filter(p=>!p.archived && p.items?.length);
    const named=active.filter(p=>p.name && question.toLowerCase().includes(p.name.toLowerCase()));
    const rows=(named.length?named:active).map(p=>{
      const {open}=eventBudgetItems(p,eventBudgetTransactions(state,p),0);
      const sum=stage=>open.reduce((s,r)=>s+((r.item.stage || "planned")===stage?r.remaining:0),0)/100;
      return {label:p.name,value:money(sum("committed"))+" committed · "+money(sum("planned"))+" planned · "+money(sum("wishlist"))+" wishlist"};
    });
    if(rows.length) return {title:"Calculated · Outstanding event items",detail:"After recorded payments. Wishlist amounts are optional. Unallocated budget and ordinary bills are excluded.",rows,source:{kind:"trips"}};
  }
  if(/\b(duplicates?|duplicated|double[ -]counted|charged twice)\b/i.test(question)){
    const events=eventIssues(state).filter(row=>row.duplicates.length);
    const exact=duplicateGroups(state.transactions);
    const rows=events.flatMap(({event,duplicates})=>duplicates.map(t=>({label:event.name+" · "+t.what,value:money(t.amount)})))
      .concat(exact.map(group=>({label:group[0].what+" · "+fmtDate(group[0].date),value:group.length+" × "+money(group[0].amount)})));
    return {title:rows.length ? "Possible overlaps" : "No matching duplicates found",
      detail:"I checked same-day purchases with the same account, name and amount, plus similar event payments. Check the receipt before combining anything.",
      rows:rows.slice(0,8),source:rows.length ? {kind:"duplicates"} : null};
  }
  if(/\b(update|refresh|record) (?:my |the )?(?:account )?balances?\b/i.test(question))
    return {title:"Update balances",detail:"Check the combined change before saving.",source:{kind:"balances"}};
  if(/\b(paid|repaid)\b.*\b(?:credit )?card\b/i.test(question)){
    const cards=state.accounts.filter(a=>a.type==="credit");
    const rows=state.transfers.filter(r=>r.date<=today && cards.some(c=>c.name===r.to)).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,4);
    const statements=confirmedCardRepayments(state.accounts,state.transfers,state.monthReviews,today)
      .filter(s=>!s.superseded).sort((a,b)=>b.date.localeCompare(a.date));
    const latest=statements.filter((s,i)=>statements.findIndex(r=>r.card===s.card)===i);
    const status=latest.map(s=>s.card+" · due "+fmtDate(s.date,{year:true})+" · "+(s.paid?"paid in full":money(s.amount)+" remaining")).join(". ");
    return {title:"Check card repayments",detail:status || (rows.length ? "These transfers are already recorded. Compare with the card statement before adding another." : "I found no transfers to your cards. Check your statement before recording a payment."),
      rows:rows.map(r=>({label:r.to+" · "+fmtDate(r.date,{year:true}),value:money(r.amount)})),source:{kind:"bills"}};
  }
  if(/\b(bought|purchased|spent|allocate|assign)\b/i.test(question)){
    const q=question.toLowerCase();
    const events=[...state.projects,...state.trips].filter(e=>!e.archived && e.items?.length &&
      (e.name && q.includes(e.name.toLowerCase()) || e.items.some(i=>i.store && q.includes(i.store.toLowerCase()))));
    if(events.length===1){
      const event=events[0];
      const stores=event.items.filter(i=>i.store && q.includes(i.store.toLowerCase())).map(i=>i.store.toLowerCase());
      const rows=eventPayments(state,event).filter(t=>!t.splitGroup &&
        (!stores.length || stores.some(store=>t.what?.toLowerCase().includes(store)) || event.items.some(i=>i.id===t.eventItemId && stores.includes(i.store?.toLowerCase()))));
      return {title:event.name,detail:"Check the payments already recorded before logging another purchase. You can allocate one charge to several items.",
        rows:rows.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,5).map(t=>({label:t.what+" · "+fmtDate(t.date),value:money(t.amount)})),
        source:rows.length ? {kind:"eventPayments",id:event.id} : {kind:"eventLog",id:event.id}};
    }
  }
  const salary=question.match(/\b(?:salary|pay)\s+(?:increased|changed|rose|went up)\s+to\s*\$?([\d,]+(?:\.\d+)?)(k)?\b/i);
  if(!salary) return null;
  const annual=Number(salary[1].replaceAll(",",""))*(salary[2]?1000:1);
  const candidates=state.income.filter(r=>r.id && r.person && r.incomeType==="Gross" && !r.computed && /salary|wage/i.test(r.what));
  const named=candidates.filter(r=>question.toLowerCase().includes(r.person.toLowerCase()));
  const row=named.length===1 ? named[0] : candidates.length===1 ? candidates[0] : null;
  if(!row || !annual || !periodsOf(1,row.freq).yearly || /per (?:month|week|fortnight)|monthly|weekly/i.test(question))
    return {title:"Choose a salary",detail:"Specify the person and annual amount, or open Income to choose the pay line.",source:{kind:"income"}};
  const amount=Math.round(annual/periodsOf(1,row.freq).yearly*100)/100;
  const prior=computePersonTax(row.person);
  const next=computePersonTax(row.person,{payPreview:{id:row.id,amount}});
  return {title:row.person+" · "+money(annual)+" a year",detail:"Estimated annual changes using this year’s tax settings. Check the effective date before recording the change. Future changes must wait until they take effect.",
    rows:[["Take-home","netTakeHome"],["Tax","totalTax"],["Employer super","sg"]].map(([label,key])=>({label,value:money(next[key]-prior[key])})),
    source:{kind:"payDraft",id:row.id,amount,freq:row.freq,person:row.person,date:question.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] || ""}};
}
