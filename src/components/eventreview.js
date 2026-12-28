import { state, saveBatch, genId } from "../state.js";
import { eventBudget, eventItem } from "../calc/projects.js";
import { allocatePayment, pairKey, eventPayments, canAllocate, overlaps } from "../calc/eventreview.js";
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

export function openPayments(id){
  const event = eventBudget(state,id);
  if(!event || event.archived) return;
  const rows = eventPayments(state,event);
  const groups=[[],[],[]];
  rows.forEach((t,i)=>{
    const enabled=canAllocate(state,t);
    const warning=enabled && overlaps(state,event,t).length;
    const order=warning ? 0 : enabled && !t.eventGeneral && !eventItem(event,t.eventItemId) ? 1 : 2;
    groups[order].push('<button class="manage-row" data-payment="'+i+'" '+(enabled?'':'disabled')+'><b>'+esc(t.what || "Purchase")+
      '</b><strong>'+money(t.amount)+'</strong><small>'+esc(fmtDate(t.date))+' · '+name(event,t)+
      (enabled?'':' · Manage in Transactions')+'</small></button>');
  });
  const pending=groups[0].length+groups[1].length;
  const d=panel("Review payments",'<p>'+esc(event.name)+' · Already included in spending</p>'+
    (groups[0].length?'<h3 class="manage-warning">Possible duplicates</h3>'+groups[0].join(""):"")+
    (groups[1].length?'<h3>Choose an item or keep as general</h3>'+groups[1].join(""):"")+
    (groups[2].length?'<details '+(pending?'':'open')+'><summary>Other payments · '+groups[2].length+'</summary>'+groups[2].join("")+'</details>':''));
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
  const related=event.items.filter(i=>i.id===t.eventItemId || matches.some(r=>r.eventItemId===i.id));
  const rest=event.items.filter(i=>!related.includes(i));
  const items=[...related,...rest,{id:"",name:"General spending"}];
  const total = Math.round(t.amount*100);
  const d = panel("Allocate payment",'<form><p class="manage-total"><strong>'+money(t.amount)+'</strong>'+esc(t.what || "Purchase")+' · '+esc(fmtDate(t.date))+'</p>'+
    (matches.length?'<h3 class="manage-warning">Possible duplicates</h3><p>Select only payments already included in this charge. You’ll review the change before saving.</p>':'')+
    matches.map((r,i)=>'<label class="manage-match"><input type="checkbox" data-match="'+i+'" '+(!canAllocate(state,r)||r.receipts?.length?'disabled':'')+
      '><span>'+name(event,r)+'</span><strong>'+money(r.amount)+'</strong></label>').join("")+
    '<h3>Allocate to items</h3>'+
    items.map((item,i)=>(i===related.length && related.length && rest.length ? '<details><summary>More items · '+rest.length+'</summary>' : '')+
      (i===items.length-1 && related.length && rest.length ? '</details>' : '')+
      '<label class="manage-row"><span>'+esc(item.name)+'</span><input class="field-control" data-part="'+i+'" type="number" min="0" step=".01" inputmode="decimal" placeholder="0.00" value="'+
      ((t.eventItemId||"")===item.id ? Number(t.amount) : "")+'"></label>').join("")+
    '<label>New item for general spending (optional)<input class="field-control" maxlength="70" name="extra" placeholder="e.g. Delivery"></label>'+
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
  const selected = ()=>[...form.querySelectorAll(":checked")].map(el=>matches[Number(el.dataset.match)]);
  let ready = false;
  function update(){
    ready=false;
    const left = total-parts().reduce((s,p)=>s+p.cents,0);
    form.querySelector("output").textContent = left ? money(Math.abs(left)/100)+(left>0?" left":" over") : "Fully allocated";
    const b=form.querySelector("footer button");
    b.disabled=!!left;
    b.textContent="Review allocation";
  }
  form.oninput=e=>{
    if(e.target.matches("[data-match]") && !selected().length){
      inputs.forEach(el=>{el.value=el.defaultValue;});
    }else if(e.target.matches("[data-match]")){
      const sums=items.map(item=>selected().filter(r=>r.eventItemId===item.id).reduce((s,r)=>s+Math.round(r.amount*100),0));
      const left=total-sums.reduce((a,b)=>a+b,0);
      if(left>=0){
        sums[sums.length-1]=left;
        inputs.forEach((el,i)=>{el.value=sums[i]?String(sums[i]/100):"";});
      }
    }
    update();
  };
  update();
  form.onsubmit=e=>{
    e.preventDefault();
    const out=form.querySelector("output");
    if(!state.transactions.includes(t) || before!==snapshot()){ out.textContent="Records changed. Reopen this payment."; return; }
    const remove=selected();
    const extra=form.elements.extra.value.trim();
    const general=parts().find(p=>!p.id);
    if(extra && !general){ out.textContent="Enter the new item amount under General spending."; return; }
    if(extra && event.items.some(i=>i.name.toLowerCase()===extra.toLowerCase())){out.textContent="This item exists. Use the row above.";return;}
    const rows=allocatePayment(state,event,t,parts(),remove);
    if(!rows){ out.textContent="Allocate each replaced amount to its original item, or leave it unchecked."; return; }
    if(!ready){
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
      st.transactions=rows;
    })) d.close();
  };
}
