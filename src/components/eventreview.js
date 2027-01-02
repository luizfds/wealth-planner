import { state, saveBatch, genId } from "../state.js";
import { eventBudget, eventItem } from "../calc/projects.js";
import { suggestedItem, allocatePayment, pairKey, eventPayments, canAllocate, overlaps } from "../calc/eventreview.js";
import { escapeAttr as esc } from "../lib/html.js";
import { fmtCurrency2, fmtDate } from "../lib/format.js";
import { panel } from "./manage.js";

const money = v=>fmtCurrency2.format(v);
const name = (event,t)=>esc(eventItem(event,t.eventItemId)?.name || "General spending");
export function reviewPayments(event){
  const rows = eventPayments(state,event);
  const attention = rows.filter(t=>overlaps(state,event,t).length || (!t.eventGeneral && canAllocate(state,t) && !eventItem(event,t.eventItemId)));
  const label = attention.length ? "Review "+attention.length+" purchase"+(attention.length===1?"":"s") : "Manage payments";
  return !event.archived && rows.length && event.items?.length ?
    '<button class="btn btn-sm" data-payments="'+esc(event.id)+'">'+label+'</button>' : "";
}

export function openPayments(id,itemId=""){
  const event = eventBudget(state,id);
  if(!event || event.archived) return;
  const rows = eventPayments(state,event);
  const groups=[[],[],[]];
  let unallocated=0;
  const selected=eventItem(event,itemId);
  rows.forEach((t,i)=>{
    const enabled=canAllocate(state,t);
    const warning=enabled && overlaps(state,event,t).length;
    const order=warning ? 0 : enabled && !t.eventGeneral && !eventItem(event,t.eventItemId) ? 1 : 2;
    if(order===1) unallocated+=Math.round(t.amount*100);
    const hint=order===1 && suggestedItem(state,event,t);
    const detail=hint?"Suggested · "+esc(hint.item.name):name(event,t)+(t.autoEventItem?" · Auto-assigned":"");
    groups[order].push('<button class="manage-row" data-payment="'+i+'" '+(enabled?'':'disabled')+'><b>'+esc(t.what || "Purchase")+
      '</b><strong>'+money(t.amount)+'</strong><small>'+esc(fmtDate(t.date))+' · '+detail+
      (enabled?'':' · Manage in Transactions')+'</small></button>');
  });
  const pending=groups[0].length+groups[1].length;
  const d=panel("Review payments",'<p><b>'+esc(event.name)+'</b><br><span class="work-note">'+
    (pending?pending+' to review · ':'')+'Already included in spending</span></p>'+
    '<label class="work-filter">Find a payment<input type="search" class="field-control" data-find-payment placeholder="Store, item, amount or date"></label><p role="status" data-found></p>'+
    (groups[0].length?'<h3 class="manage-warning">Possible duplicates · '+groups[0].length+'</h3>'+groups[0].join(""):"")+
    (groups[1].length?'<h3>Unassigned · '+money(unallocated/100)+'</h3>'+groups[1].join(""):"")+
    (groups[2].length?'<details '+(pending?'':'open')+'><summary>Other payments · '+groups[2].length+'</summary>'+groups[2].join("")+'</details>':'')+
    '<label class="manage-match"><input type="checkbox" data-auto-items '+(event.autoItems===true?'checked':'')+'><span>Auto-assign future imports<small>Only for this event, after the same merchant goes to one item on three different days.</small></span></label>');
  const find=d.querySelector("[data-find-payment]");
  function filter(){
    const query=find.value.trim().toLowerCase().replaceAll(",","");
    let count=0;
    for(const b of d.querySelectorAll("[data-payment]")){
      const t=rows[Number(b.dataset.payment)];
      const item=eventItem(event,t.eventItemId);
      const terms=[t.what,t.amount,t.date,item?.name,item?.store,b.textContent].join(" ").toLowerCase().replaceAll(",","");
      b.hidden=query ? !terms.includes(query) : false;
      if(!b.hidden) count++;
    }
    for(const h of d.querySelectorAll("h3")){
      h.dataset.full ||= h.textContent;
      h.textContent=query?h.dataset.full.split(" · ")[0]:h.dataset.full;
      let next=h.nextElementSibling;
      while(next?.matches("[data-payment]") && next.hidden) next=next.nextElementSibling;
      h.hidden=!next?.matches("[data-payment]");
    }
    const other=d.querySelector("details");
    if(other){
      other.hidden=!other.querySelector("[data-payment]:not([hidden])");
      other.open=!!query || !pending;
    }
    d.querySelector("[data-found]").textContent=query?(count?count+" of "+rows.length+" payments":"No matches. Try a store or amount."):"";
  }
  find.oninput=filter;
  if(selected){ find.value=selected.name; filter(); }
  d.querySelector("[data-auto-items]").onchange=e=>{
    if(eventBudget(state,id)!==event || event.archived){ d.close(); return; }
    const enabled=e.target.checked;
    saveBatch([event.lineId?"trips":"projects"],enabled?"Auto-assignment on":"Auto-assignment off",()=>{
      event.autoItems=enabled;
    });
    d.close();
  };
  d.onclick = e=>{
    const b=e.target.closest("[data-payment]");
    if(b){ d.close(); editPayment(event,rows[Number(b.dataset.payment)]); }
  };
}

export function openAllocation(t){
  const event=eventBudget(state,t.project || t.trip);
  if(event?.items?.length && !event.archived && canAllocate(state,t)) editPayment(event,t);
}

function editPayment(event,t){
  const snapshot = ()=>JSON.stringify([eventBudget(state,event.id),state.transactions,state.eventSharing]);
  const before = snapshot();
  const matches = overlaps(state,event,t);
  const hint=suggestedItem(state,event,t);
  const related=event.items.filter(i=>i===hint?.item || i.id===t.eventItemId || matches.some(r=>r.eventItemId===i.id));
  const rest=event.items.filter(i=>!related.includes(i));
  const items=[...related,...rest,{id:"",name:"General spending"}];
  const total = Math.round(t.amount*100);
  const generalIndex=items.length-1;
  const current=items.findIndex(item=>item.id===t.eventItemId);
  let destination=hint?items.indexOf(hint.item):current<0?generalIndex:current;
  let split=false;
  const d = panel("Allocate payment",'<form><p class="manage-total"><strong>'+money(t.amount)+'</strong>'+esc(t.what || "Purchase")+' · '+esc(fmtDate(t.date))+'</p>'+
    (matches.length?'<h3 class="manage-warning">Possible duplicates · '+matches.length+'</h3><p>Select only payments already included in this charge. You’ll review the change before saving.</p>':'')+
    matches.map((r,i)=>'<label class="manage-match"><input type="checkbox" data-match="'+i+'" '+(!canAllocate(state,r)||r.receipts?.length?'disabled':'')+
      '><span>'+name(event,r)+'<small>'+esc(fmtDate(r.date))+'</small></span><strong>'+money(r.amount)+'</strong></label>').join("")+
    (hint?'<p>Suggested <strong>'+esc(hint.item.name)+'</strong> from past payments to this merchant.</p>':'')+
    '<h3>Where should this go?</h3>'+
    '<div class="allocation-mode"><button type="button" data-single>One item</button><button type="button" data-split>Split payment</button></div>'+
    '<div data-choices>'+items.map((item,i)=>'<button type="button" class="manage-row" data-choice="'+i+'"><span>'+esc(item.name)+'</span></button>').join("")+
    '<button type="button" class="manage-row" data-choice="'+items.length+'">＋ New item</button></div>'+
    '<div data-amounts hidden><p data-hint></p>'+
    '<details class="work-fold" data-ratio><summary>Split by percentage or equally</summary>'+
    '<label class="work-filter">Second item<select class="field-control" data-second></select></label>'+
    '<label class="work-filter">Share for second item (%)<input class="field-control" type="number" step=".01" min="0" max="100" data-percent value="50"></label>'+
    '<button type="button" class="btn btn-sm" data-apply-percent>Apply split</button></details>'+
    items.map((item,i)=>'<label class="manage-row"><span>'+esc(item.name)+'</span><input class="field-control" data-part="'+i+'" type="number" min="0" step=".01" inputmode="decimal" placeholder="0.00"></label>').join("")+'</div>'+
    '<div data-create hidden><label><span data-new-label>New item name</span><input class="field-control" maxlength="70" name="extra" placeholder="e.g. Delivery"></label></div>'+
    (t.reviewed===false?'<label class="manage-match"><input type="checkbox" data-finish-import><span>Also finish import review<small>'+esc(t.category || (t.linkedExpenseId?"Keep current budget line":"No category"))+'</small></span></label>':'')+
    '<footer><output aria-live="polite"></output><button class="btn btn-primary">Review allocation</button></footer></form>');
  const form = d.querySelector("form");
  if(matches.length){
    const separate=document.createElement("button");
    separate.type="button";
    separate.className="btn btn-sm";
    separate.textContent="These are separate purchases";
    separate.onclick=()=>{
      if(!state.transactions.includes(t) || before!==snapshot()) return;
      if(saveBatch(["transactions"],"Kept separate",()=>{
        t.separatePayments=matches.map(p=>pairKey(t,p));
      })) d.close();
    };
    form.querySelector("h3:not(.manage-warning)").before(separate);
  }
  const inputs = [...form.querySelectorAll("[data-part]")];
  const parts = ()=>inputs.map((input,i)=>({id:items[i].id,cents:Math.round(input.valueAsNumber*100)})).filter(p=>p.cents);
  const selected = ()=>[...form.querySelectorAll("[data-match]:checked")].map(el=>matches[Number(el.dataset.match)]);
  const single=form.querySelector("[data-single]");
  const multiple=form.querySelector("[data-split]");
  const choices=form.querySelector("[data-choices]");
  const amounts=form.querySelector("[data-amounts]");
  const create=form.querySelector("[data-create]");
  const extraInput=form.elements.extra;
  const base=()=>Math.min(destination,generalIndex);
  let ready = false;
  function display(){
    const replacing=selected().length>0;
    single.disabled=replacing;
    single.setAttribute("aria-pressed",String(!split));
    multiple.setAttribute("aria-pressed",String(split));
    choices.hidden=split;
    amounts.hidden=!split;
    form.querySelector("[data-ratio]").hidden=replacing || !split;
    form.querySelector("[data-percent]").disabled=replacing || !split;
    form.querySelector("[data-second]").innerHTML=items.map((item,i)=>i===base()?"":'<option value="'+i+'">'+esc(item.name)+'</option>').join("");
    create.hidden=!split && destination!==items.length;
    create.querySelector("span").textContent=split?"New item for general spending (optional)":"New item name";
    extraInput.required=!create.hidden && !split;
    choices.querySelectorAll("button").forEach((b,i)=>b.setAttribute("aria-pressed",String(i===destination)));
    inputs.forEach((input,i)=>{
      input.readOnly=split && !replacing && i===base();
      if(!replacing) input.value=i===base()?String(total/100):"";
    });
    if(split){
      const label=inputs[base()].closest("label");
      amounts.querySelector("[data-hint]").textContent=replacing?"Check the amounts before replacing payments.":"Enter amounts for other items. The rest goes to "+items[base()].name+".";
      if(!replacing) amounts.querySelector("[data-hint]").after(label);
    }
    update();
  }
  choices.onclick=e=>{
    const button=e.target.closest("[data-choice]");
    if(!button) return;
    destination=Number(button.dataset.choice);
    if(destination!==items.length) extraInput.value="";
    display();
    if(!create.hidden) extraInput.focus();
  };
  single.onclick=()=>{if(split){split=false;display();}};
  multiple.onclick=()=>{if(!split){split=true;display();}};
  function update(){
    ready=false;
    if(split && !selected().length){
      const remainder=inputs.reduce((sum,input,i)=>i===base()?sum:sum-Math.round((input.valueAsNumber||0)*100),total);
      inputs[base()].value=String(Math.max(0,remainder)/100);
    }
    const left = total-parts().reduce((s,p)=>s+p.cents,0);
    form.querySelector("output").textContent = left ? money(Math.abs(left)/100)+(left>0?" left":" over") : "Fully allocated";
    const b=form.querySelector("footer button");
    b.disabled=!!left;
    if(!split) form.querySelector("output").textContent="";
    b.textContent=split?"Review allocation":"Save allocation";
  }
  form.querySelector("[data-apply-percent]").onclick=()=>{
    const percent=form.querySelector("[data-percent]");
    const index=Number(form.querySelector("[data-second]").value);
    if(!split || selected().length || index===base() || !inputs[index] || !percent.reportValidity() || !Number.isFinite(percent.valueAsNumber)) return;
    inputs.forEach(el=>{ el.value=""; });
    inputs[index].value=String(Math.round(total*percent.valueAsNumber/100)/100);
    update();
  };
  form.oninput=e=>{
    if(e.target.matches("[data-match]") && !selected().length){
      split=false;
      display();
    }else if(e.target.matches("[data-match]")){
      split=true;
      display();
      const sums=items.map(item=>selected().filter(r=>r.eventItemId===item.id).reduce((s,r)=>s+Math.round(r.amount*100),0));
      const left=total-sums.reduce((a,b)=>a+b,0);
      if(left<0) inputs.forEach(el=>{el.value="";});
      if(left>=0){
        sums[sums.length-1]=left;
        inputs.forEach((el,i)=>{el.value=sums[i]?String(sums[i]/100):"";});
      }
    }
    update();
  };
  display();
  form.onsubmit=e=>{
    e.preventDefault();
    const out=form.querySelector("output");
    if(!state.transactions.includes(t) || before!==snapshot()){ out.textContent="Records changed. Reopen this payment."; return; }
    const remove=selected();
    const extra=create.hidden?"":extraInput.value.trim();
    const general=parts().find(p=>!p.id);
    if(extra && !general){ out.textContent="Enter the new item amount under General spending."; return; }
    if(extra && event.items.some(i=>i.name.toLowerCase()===extra.toLowerCase())){out.textContent="This item exists. Use the row above.";return;}
    const rows=allocatePayment(state,event,t,parts(),remove);
    if(!rows){ out.textContent="Allocate each replaced amount to its original item, or leave it unchecked."; return; }
    if(split && !ready){
      out.textContent=remove.length ? "Remove "+remove.length+" manual payment(s) and reduce spending by "+money(remove.reduce((s,r)=>s+Number(r.amount),0))+"?" : "Total spending stays the same.";
      form.querySelector("footer button").textContent="Confirm allocation";
      ready=true;
      return;
    }
    const keys=["transactions"];
    if(extra) keys.push(event.lineId ? "trips" : "projects");
    if(saveBatch(keys,"Allocation saved",st=>{
      if(extra){
        const item={id:genId("item"),name:extra,budget:general.cents/100};
        const payment=rows.find(r=>(r.id===t.id || r.splitGroup===t.id) && r.eventGeneral);
        if(!payment) return false;
        payment.eventItemId=item.id;
        delete payment.eventGeneral;
        event.items.push(item);
      }
      if(form.querySelector("[data-finish-import]")?.checked){
        for(const row of rows) if(row.id===t.id || row.splitGroup===t.id) row.reviewed=true;
      }
      st.transactions=rows;
    })) d.close();
  };
}
