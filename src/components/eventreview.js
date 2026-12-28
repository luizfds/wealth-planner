import { state, saveBatch } from "../state.js";
import { eventBudget, eventItem } from "../calc/projects.js";
import { allocatePayment, eventPayments, canAllocate, overlaps } from "../calc/eventreview.js";
import { escapeAttr as esc } from "../lib/html.js";
import { fmtCurrency2, fmtDate } from "../lib/format.js";
import { panel } from "./manage.js";

const money = v=>fmtCurrency2.format(v);
const name = (event,t)=>esc(eventItem(event,t.eventItemId)?.name || "General spending");
export function reviewPayments(event){
  const rows = eventPayments(state,event);
  const attention = rows.filter(t=>overlaps(state,event,t).length || (!t.eventGeneral && !eventItem(event,t.eventItemId)));
  const label = attention.length ? "Review "+attention.length+" purchase"+(attention.length===1?"":"s") : "Manage payments";
  return !event.archived && rows.length && event.items?.length ?
    '<button class="btn btn-sm" data-payments="'+esc(event.id)+'">'+label+'</button>' : "";
}

export function openPayments(id){
  const event = eventBudget(state,id);
  if(!event || event.archived) return;
  const rows = eventPayments(state,event);
  const d = panel(event.name,'<p>Already included in spending. Assign a payment to one or more items, or keep it as general spending.</p>'+
    rows.map((t,i)=>{
      const warning = overlaps(state,event,t).length;
      const order = warning ? 0 : !t.eventGeneral && !eventItem(event,t.eventItemId) ? 1 : 2;
      return {order, html:'<button class="manage-row" data-payment="'+i+'" '+(canAllocate(state,t)?'':'disabled')+'><b>'+esc(t.what || "Purchase")+
        '</b><strong>'+money(t.amount)+'</strong><small>'+esc(fmtDate(t.date))+' · '+name(event,t)+(warning?' · Possible duplicate':'')+
        (canAllocate(state,t)?'':' · Manage in Transactions')+'</small></button>'};
    }).sort((a,b)=>a.order-b.order).map(r=>r.html).join(""));
  d.onclick = e=>{
    const b=e.target.closest("[data-payment]");
    if(b){ d.close(); editPayment(event,rows[Number(b.dataset.payment)]); }
  };
}

function editPayment(event,t){
  const snapshot = ()=>JSON.stringify([eventBudget(state,event.id),state.transactions]);
  const before = snapshot();
  const matches = overlaps(state,event,t);
  const items = [...event.items,{id:"",name:"General spending"}];
  const total = Math.round(t.amount*100);
  const d = panel(t.what || "Allocate payment",'<form><p>'+esc(fmtDate(t.date))+' · '+money(t.amount)+'</p>'+
    matches.map((r,i)=>'<label><input type="checkbox" data-match="'+i+'" '+(!canAllocate(state,r)||r.receipts?.length?'disabled':'')+
      '> Replace possible duplicate · '+name(event,r)+' '+money(r.amount)+'</label>').join("")+
    '<p>Enter the amount for each item. Leave unused items blank.</p>'+
    items.map((item,i)=>'<label class="manage-row">'+esc(item.name)+'<input class="field-control" data-part="'+i+'" type="number" min="0" step=".01" inputmode="decimal" placeholder="0.00" value="'+
      ((t.eventItemId||"")===item.id ? Number(t.amount) : "")+'"></label>').join("")+
    '<footer><output aria-live="polite"></output><button class="btn btn-primary">Review allocation</button></footer></form>');
  const form = d.querySelector("form");
  const inputs = [...form.querySelectorAll("[data-part]")];
  const parts = ()=>inputs.map((input,i)=>({id:items[i].id,cents:Math.round(input.valueAsNumber*100)})).filter(p=>p.cents);
  const selected = ()=>[...form.querySelectorAll(":checked")].map(el=>matches[Number(el.dataset.match)]);
  let ready = false;
  function update(){
    ready=false;
    const left = total-parts().reduce((s,p)=>s+p.cents,0);
    form.querySelector("output").textContent = left ? money(Math.abs(left)/100)+(left>0?" left":" over") : "Fully allocated";
    const b=form.querySelector("button");
    b.disabled=!!left;
    b.textContent="Review allocation";
  }
  form.oninput=update;
  update();
  form.onsubmit=e=>{
    e.preventDefault();
    const out=form.querySelector("output");
    if(before!==snapshot()){ out.textContent="Records changed. Reopen this payment."; return; }
    const remove=selected();
    const rows=allocatePayment(state,event,t,parts(),remove);
    if(!rows){ out.textContent="Allocate each replaced amount to its original item, or leave it unchecked."; return; }
    if(!ready){
      out.textContent=remove.length ? "Remove "+remove.length+" manual payment(s) and reduce spending by "+money(remove.reduce((s,r)=>s+Number(r.amount),0))+"?" : "Total spending stays the same.";
      form.querySelector("button").textContent="Confirm allocation";
      ready=true;
      return;
    }
    if(saveBatch(["transactions"],"Allocation saved",st=>{st.transactions=rows;})) d.close();
  };
}
