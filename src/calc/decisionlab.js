import { nextPayDate, isActiveOn } from "./ledger.js";
import { billsForMonth } from "./bills.js";
import { liquidityForecast, allocationRoom } from "./liquidity.js";
import { getTaxPeople, computePersonTax, incomeTaxAU, medicareLevyAU, litoAU, statutorySuperGuaranteeRate } from "./tax.js";

export function reducedHours(salary,percent,fy){
  const after=salary*(1-percent/100);
  const tax=n=>Math.max(0,incomeTaxAU(n,fy)-litoAU(n,fy))+medicareLevyAU(n,fy);
  const saving=tax(salary)-tax(after);
  return {saving,monthly:(salary-after-saving)/12,superLoss:(salary-after)*statutorySuperGuaranteeRate(fy)/100};
}

// Change only the selected pay row. A filed statement would override it, so compare
// the two current household estimates using the same deductions and tax settings.
export function householdHours(line,percent,items){
  const people=getTaxPeople();
  if(!line?.id || !people.includes(line.person) || line.incomeType!=="Gross" || line.irregular ||
    !(line.amount>0) || !(percent>0 && percent<=100)) return null;
  function totals(payPreview){
    const options={householdPreview:true,payPreview,deductibleItems:items};
    const rows=people.map(person=>computePersonTax(person,options));
    const sum=key=>rows.reduce((n,t)=>n+t[key],0);
    return {tax:sum("totalTax"),help:sum("helpRepayment"),cash:sum("netTakeHome"),sg:sum("sg"),superNet:sum("superNet")};
  }
  const before=totals(), after=totals({id:line.id,amount:Number(line.amount)*(1-percent/100)});
  if(![...Object.values(before),...Object.values(after)].every(Number.isFinite)) return null;
  return {before,after,person:line.person,saving:before.tax-after.tax,monthly:(before.cash-after.cash)/12,
    superLoss:before.sg-after.sg,netSuperLoss:before.superNet-after.superNet};
}

export function compareSpending(inputs,goals,amount,monthlyLoss=0,scope="plan"){
  const projects=(inputs.projects||[]).map(p=>scope==="plan" || !p.items?.length?p:{...p,itemsOnly:true,
    items:(p.items||[]).map(i=>({...i,stage:i.stage==="cancelled"?"cancelled":scope==="all" || i.stage==="committed"?"committed":"wishlist"}))});
  function run(label,cost,delay,loss){
    const months=inputs.months.map((m,i)=>({...m,net:m.net-loss-(delay && i===delay?cost:0)}));
    const forecast=liquidityForecast({...inputs,projects,months,startCash:inputs.startCash==null?null:inputs.startCash-(delay?0:cost)});
    const {room}=allocationRoom(forecast,goals);
    return {label,room,low:room==null?null:forecast.lowest.balance,reason:forecast.missing[0],
      settlement:room==null?null:forecast.events.map(e=>forecast.months[e.index].balance)};
  }
  return [run("Baseline",0,0,0),run("Now",amount,0,monthlyLoss),run("Half now",Math.round(amount*50)/100,0,monthlyLoss),
    ...(inputs.months.length>3?[run("In 3 months",amount,3,monthlyLoss)]:[])];
}

export function householdTimeline(st,f,today){
  const rows=[];
  const end=f.months.at(-1);
  if(!end) return rows;
  const until=end.year+"-"+String(end.month).padStart(2,"0");
  function add(date,name,amount,page,record=""){
    if(date && date.slice(0,7)>=today.slice(0,7) && date.slice(0,7)<=until) rows.push({date,name,amount,page,record});
  }
  for(const row of st.income || []){
    if(!row.irregular && row.freq!=="Yearly") continue;
    const date=nextPayDate(row,st.transactions,today);
    if(date && isActiveOn(row,date)) add(date,(row.what || "Income")+" · scheduled "+(row.incomeType==="Gross"?"gross":"income"),Number(row.amount)||null,"expenses/income");
  }
  const annual=(st.shared || []).filter(line=>line.freq==="Yearly");
  if(annual.length) for(const m of f.months){
    const ym=m.year+"-"+String(m.month).padStart(2,"0");
    const bills=billsForMonth(annual,st.transactions,ym,today,st);
    for(const b of Object.values(bills.days).flat()){
      if(!b.paid && !b.dismissed && !b.agent) add(b.date,b.what+" · annual bill",-b.remaining,"expenses/bills");
    }
  }
  for(const e of f.events) add(e.date,e.what+" · settlement",-e.cashToBring,"properties");
  for(const m of f.months) for(const p of m.payments||[]){
    add(p.date || m.year+"-"+String(m.month).padStart(2,"0"),p.what,p.amount,p.eventId?"expenses/trips":"properties",p.eventId?"event-budget-"+p.eventId:"");
  }
  for(const p of st.properties||[]) for(const loan of p.loans||[]){
    if(!loan.endedOn && loan.fixedUntil>=today) add(loan.fixedUntil,p.what+" · fixed term ends",null,"properties");
  }
  for(const r of st.moneyDecisions||[]) if(!r.archived) add(r.reviewOn,r.title+" · review",null,"plan/goals","money-decision-"+r.id);
  for(const p of st.projects||[]) if(!p.archived) for(const item of p.items||[]){
    if(item.stage==="cancelled") continue;
    if(!item.delivered) add(item.deliveryDate,item.name+" · delivery",null,"expenses/trips","event-budget-"+p.id);
    add(item.installDate,item.name+" · installation",null,"expenses/trips","event-budget-"+p.id);
  }
  for(const m of f.months) if(m.month===6) add(m.year+"-06-30","Financial year ends",null,"tax/year");
  return rows.sort((a,b)=>a.date.localeCompare(b.date));
}
