import { retirementPlan } from "../calc/retirement.js";
import { ageForOdds, retirementOdds, LIVE_TO } from "../calc/outcomes.js";
import { fireSettings } from "../calc/fire.js";
import { unconvertedHoldings } from "../calc/engine.js";
import { addDays } from "../calc/weekrecap.js";
import { isActiveOn } from "../calc/ledger.js";
import { householdHours, compareSpending, reducedHours, householdTimeline } from "../calc/decisionlab.js";
import { state } from "../state.js";
import { fyOfDate } from "../calc/tax.js";
import { emergencyFund } from "../calc/emergency.js";
import { cashReservations } from "../calc/savegoals.js";
import { fmtCurrency0, fmtDate } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { offsetPlanningModel } from "./offsetplanner.js";

const money=n=>fmtCurrency0.format(n);
function payRows(today){
  return state.income.filter(i=>i.id && i.incomeType==="Gross" && i.person && !i.irregular && i.amount>0 && isActiveOn(i,today));
}
export function labHtml(today){
  return '<details class="work-fold"><summary>Simulate a purchase or reduced hours</summary>'+
  '<form class="planning-fields" data-lab><label>Extra purchase ($)<input class="field-control" type="number" inputmode="decimal" min="0" step=".01" name="cost" placeholder="0.00"></label>'+
  '<details class="lab-settings"><summary>Reduced hours &amp; forecast settings</summary>'+
  '<label>Project payments<select class="field-control" name="scope"><option value="plan">Current forecast</option><option value="ordered">Committed items only</option><option value="all">All items including wishlist</option></select></label>'+
  '<label>Offset rate (%) if paying from offset<input class="field-control" type="number" inputmode="decimal" min="0" max="100" step=".01" name="rate" placeholder="Optional"></label>'+
  '<label>Income to change<select class="field-control" name="payId"><option value="">Manual salary estimate</option>'+
  payRows(today).map(i=>'<option value="'+escapeAttr(i.id)+'">'+escapeAttr(i.person+" · "+i.what)+'</option>').join("")+'</select></label>'+
  '<label>Annual gross salary ($)<input class="field-control" type="number" inputmode="decimal" min="0" step=".01" name="salary" placeholder="For reduced hours"></label>'+
  '<label>Hours reduction (%)<input class="field-control" type="number" inputmode="decimal" min="0" max="100" step=".1" name="cut" value="0"></label></details>'+
  '<button class="btn btn-primary">Compare impact</button></form><div role="region" aria-label="Comparison results" tabindex="-1" data-impact></div></details>'+
  '<details class="work-fold" data-timeline><summary>Household timeline · 12 months</summary><div></div></details>';
}

export function simulate(model,v){
  const work=v.payId && +v.cut ? householdHours(payRows(model.today).find(i=>i.id===v.payId),+v.cut,model.lines) :
    reducedHours(+v.salary,+v.cut,fyOfDate(model.today));
  if(!work) return {work:null,result:[]};
  const result=compareSpending(model.fullBudgetInputs || model.inputs,cashReservations(),+v.cost,work.monthly,v.scope);
  if(!+v.cost && +v.cut) return {work,result:[result[0],{...result[1],label:"Reduced hours",monthlyLoss:work.monthly}]};
  return {work,result};
}

export function simulationSnapshot(row,draft){
  if(row.label==="Reduced hours") return {cash:row.low,gap:row.room==null?null:Math.max(0,-row.room),amount:Math.round(row.monthlyLoss*100)/100,goalDate:"",benefit:0,ready:row.room!=null && row.room>=0};
  const amount=row.label==="Half now"?Math.round(draft.cost*50)/100:draft.cost;
  return {cash:row.low,gap:row.room==null?null:Math.max(0,-row.room),amount,goalDate:"",
    benefit:amount*draft.rate/100,ready:row.room!=null && row.room>=0};
}

function retirementImpact(day,cost,work){
  if(unconvertedHoldings().length) return "Update exchange rates in Accounts before comparing.";
  const settings=fireSettings(day);
  const plan=retirementPlan({},settings);
  if(!plan.run || plan.age<=plan.inputs.currentAge || plan.age>=LIVE_TO) return "Set a future retirement age in Plan to compare.";
  const inputs=plan.inputs;
  const lost=work.netSuperLoss ?? work.superLoss*.85;
  if(lost>inputs.superContributions+.01) return "Check that this salary and its employer contributions are included in Plan.";
  const proposed={...inputs,firstYearCashAdjustment:-cost,annualSavings:inputs.annualSavings-work.monthly*12,
    superContributions:Math.max(0,inputs.superContributions-lost)};
  const odds=data=>retirementOdds(plan.age,data,{projection:state.projection});
  const before=odds(inputs), after=odds(proposed);
  if(!before || !after) return "Check the retirement assumptions in Plan.";
  const target=data=>ageForOdds(data,.9,{projection:state.projection,runs:400}) ?? "Not reached by 75";
  const pct=n=>(100*n).toFixed(1)+"%";
  return '<p>Stopping at '+plan.age+' · funds last to '+LIVE_TO+'</p><strong>'+pct(before.chance)+' current → '+pct(after.chance)+' proposed</strong>'+
    '<p>Downside · funds last to age '+before.worstTenthLastsTo+' → '+after.worstTenthLastsTo+' in the lowest tenth.</p>'+
    (work.person?'<p>First retirement age reaching 90% · '+target(inputs)+' → '+target(proposed)+'</p><small>400 paths per age. Uses household take-home and net super changes.</small>':'')+
    '<p class="work-note">'+before.runs+' identical market paths per option. Uses saved retirement settings'+
    (cost?' and the full purchase in year one':'')+'. '+
    (work.person?'Assumes the linked income is included and the reduction continues until retirement. ':work.monthly?'Assumes this salary is already in the plan, lower savings until retirement and 15% tax on employer contributions. ':'')+
    'Excludes offset costs and changes to project scope. Estimates only.</p>';
}

export function wireLab(root,today,save){
  root.addEventListener("toggle",e=>{
    if(!e.target.matches("[data-timeline]") || !e.target.open) return;
    const model=offsetPlanningModel(today());
    const rows=householdTimeline(state,model.fullBudgetLiquidity || model.liquidity,model.today);
    e.target.querySelector("div").innerHTML='<p class="work-note">Scheduled amounts and review dates. Open a row for details. Income may be shown before tax.</p>'+(rows.map(r=>
      '<button type="button" class="link-btn work-row" data-go="'+escapeAttr(r.page)+'"'+(r.record?' data-go-record="'+escapeAttr(r.record)+'"':'')+'><span><small>'+
      escapeAttr(r.date.length===7?r.date:fmtDate(r.date,{year:true}))+'</small>'+escapeAttr(r.name)+'</span><b>'+(r.amount==null?'›':money(r.amount))+'</b></button>').join("") ||
      '<p>No dated commitments in this forecast.</p>');
  },true);
  root.addEventListener("invalid",e=>{
    const settings=e.target.closest(".lab-settings");
    if(settings) settings.open=true;
  },true);
  root.addEventListener("input",e=>{
    if(e.target.closest("[data-lab]")){
      if(e.target.name==="payId") e.target.form.elements.salary.closest("label").hidden=!!e.target.value;
      root.querySelector("[data-impact]").textContent="";
    }
  });
  root.addEventListener("submit",e=>{
    if(!e.target.matches("[data-lab]")) return;
    e.preventDefault();
    const output=root.querySelector("[data-impact]");
    const v=Object.fromEntries(new FormData(e.target));
    if(!+v.cost && !+v.cut){
      const cost=e.target.elements.cost;
      cost.setCustomValidity("Enter a purchase amount or choose a reduction in hours.");
      cost.reportValidity();
      cost.setCustomValidity("");
      return;
    }
    if(+v.cut && !v.payId && !+v.salary){
      e.target.querySelector("details").open=true;
      const salary=e.target.elements.salary;
      salary.setCustomValidity("Enter your gross salary for reduced hours.");
      salary.reportValidity();
      salary.setCustomValidity("");
      return;
    }
    const model=offsetPlanningModel(today());
    const {work,result}=simulate(model,v);
    if(!work){ output.textContent="This income is no longer available. Choose another pay line."; return; }
    const monthly=emergencyFund().monthly;
    const rows=result;
    const best=rows.filter(r=>r.label!=="Baseline" && r.room!=null).sort((a,b)=>b.room-a.room);
    const guide=!best.length?"Confirm the missing inputs before deciding.":
      !+v.cost?(best[0].room<0?"Reduced hours leave a reserve gap. Try a smaller reduction.":"Reduced hours fit within the modelled reserve."):
      best[0].room<0?"Every alternative leaves a reserve gap. Review the price or timing.":
      result[1].room!=null && result[1].room>=0?"The full payment fits the modelled reserve. Check the paying account before committing.":
      best[0].label+" leaves the most room above reserves. Check the payment date before committing.";
    const scope=e.target.elements.scope.selectedOptions[0].textContent;
    const heading=+v.cost?money(+v.cost)+" purchase":"Income comparison";
    const options=result.slice(1).filter(r=>r.room!=null && (r.monthlyLoss==null || r.monthlyLoss>=.005));
    const previous=state.moneyDecisions.find(r=>r.id===e.target.dataset.saved);
    const selected=options.find(r=>r.label===previous?.choice) || options[0];
    output.innerHTML='<h3>'+heading+(+v.cut?' · '+Number(v.cut)+'% fewer hours':'')+'</h3>'+
      '<p class="work-note">12 months · '+escapeAttr(scope)+'</p><strong>'+escapeAttr(guide)+'</strong>'+
      '<p class="impact-label">Cash after reserves'+(options.length>1?' · Choose one to track':'')+'</p>'+
      rows.map(r=>{
        const amount=r.room==null?'<span>'+escapeAttr(r.reason || "Review goals, reserves and settlement inputs.")+'</span>':
          '<b'+(r.room<0?' class="impact-gap"':'')+'>'+money(r.room)+'</b>';
        const label='<strong>'+escapeAttr(r.label)+'</strong>';
        if(!options.includes(r) || !+v.cost) return '<div class="work-row">'+label+amount+'</div>';
        return '<label class="work-row impact-choice"><input type="radio" form="saveImpact" name="choice" value="'+escapeAttr(r.label)+'"'+
          (r===selected?' checked':'')+'>'+label+amount+'</label>';
      }).join("")+
      (+v.cost && options.length?'<small class="work-note">Half now assumes you spend half the amount, with no later payment.</small>':'')+
      (rows[0].room!=null && best.length?'<p class="work-note">Change from baseline · '+rows.slice(1).filter(r=>r.room!=null).map(r=>
        escapeAttr(r.label)+' '+(r.room===rows[0].room?'unchanged':money(Math.abs(r.room-rows[0].room))+(r.room>rows[0].room?' more':' less'))).join(' · ')+'</p>':'')+
      '<details><summary>Cash lows &amp; assumptions</summary>'+
      '<p class="work-note">Full budget at current rates. All options use the same project scope.'+
      (+v.cut?' Reduced hours start now in each alternative.':'')+
      '</p>'+
      rows.filter(r=>r.room!=null).map(r=>'<p><strong>'+escapeAttr(r.label)+'</strong> · Low '+money(r.low)+
        (monthly>0 && r.low>=0?' · '+(r.low/monthly).toFixed(1)+' months of essentials':'')+
        (r.settlement.length?'<br>Lowest settlement month end '+money(Math.min(...r.settlement)):"")+'</p>').join("")+
      '</details>'+
      (+v.rate && +v.cost?'<p>Annual offset benefit forgone on the full purchase · '+money(v.cost*v.rate/100)+'. Assumes the full amount offsets interest. Shown separately.</p>':'')+
      (work.before?'<p>Household cash change · '+money(-work.monthly)+'/mo</p><details class="work-fold"><summary>Household tax estimate · '+escapeAttr(work.person)+'</summary>'+
        [['Annual tax and levies','tax'],['HELP repayments','help'],['Employer super','sg']].map(([label,key])=>
          '<p class="work-note">'+label+' · '+money(work.before[key])+' → '+money(work.after[key])+'</p>').join("")+
        '<p class="work-note">Changes one gross pay line. Uses current household income, deductions, super and family settings. Averages the annual difference over 12 months. Actual payroll timing and lodged statements can differ.</p></details>':
      +v.cut?'<p>Estimated monthly take-home reduction '+money(work.monthly)+' · annual tax saving '+money(work.saving)+' · annual employer super reduction '+money(work.superLoss)+'. Salary only, resident rates, LITO and standard Medicare levy. Excludes caps, HELP and other income.</p>':'')+
      '<p class="work-note">Month-end estimates can miss daily shortfalls. No balances or plans changed.</p>';
    output.insertAdjacentHTML("beforeend",'<details class="work-fold"><summary>Compare retirement odds'+(+v.cost?' · full price':'')+'</summary><div data-retirement-impact></div></details>');
    const retirement=output.querySelector("[data-retirement-impact]");
    retirement.parentElement.ontoggle=()=>{
      if(retirement.parentElement.open && !retirement.textContent) retirement.innerHTML=retirementImpact(model.today,+v.cost,work);
    };
    if(options.length){
      const draft={cost:+v.cost,scope:v.scope,rate:+v.rate,salary:v.payId?0:+v.salary,cut:+v.cut,...(v.payId && +v.cut?{payId:v.payId}:{})};
      const reviewOn=previous?.reviewOn>=model.today?previous.reviewOn:addDays(model.today,30);
      output.insertAdjacentHTML("beforeend",'<form id="saveImpact" class="planning-fields" data-save-simulation><label>Review date<input type="date" class="field-control" name="due" value="'+escapeAttr(reviewOn)+'" min="'+model.today+'" required></label>'+
        '<button type="submit" class="btn btn-sm">'+(previous?"Update":"Save")+' comparison</button></form>');
      const form=output.querySelector("[data-save-simulation]");
      form.onsubmit=event=>{
        event.preventDefault();
        const row=+v.cost ? options.find(r=>r.label===form.elements.choice.value) : selected;
        const current=simulate(offsetPlanningModel(today()),draft);
        if(!row || JSON.stringify({work,result})!==JSON.stringify(current)){
          output.textContent="Your forecast changed. Compare again before saving.";
          return;
        }
        save(previous,draft,row,form.elements.due.value,guide);
      };
    }
    output.focus({preventScroll:true});
    output.scrollIntoView({block:"start"});
  });
}
