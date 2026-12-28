import { MARKET_CURRENCY } from "../constants.js";
import { toAudAmount } from "../calc/engine.js";
import { state, saveBatch } from "../state.js";
import { accountBalance, setAccountBalance } from "../calc/accounts.js";
import { appendHistorySnapshot } from "../calc/ledger.js";
import { localDateStr, fmtCurrency2, fmtDate } from "../lib/format.js";
import { escapeAttr as esc } from "../lib/html.js";
import { panel } from "./manage.js";

const keys=["accounts","assets","properties","debts"];
export function openBalances(){
  const today=localDateStr();
  const snapshot=()=>JSON.stringify(keys.map(k=>state[k]));
  const before=snapshot();
  const links=new Set();
  const rows=[];
  for(const a of state.accounts){
    const {balance,date,owed,source}=accountBalance(a);
    if(a.type==="agent" || (a.link && (!source || links.has(a.link))) || (!source && a.type==="offset")) continue;
    if(a.link) links.add(a.link);
    rows.push({label:a.name,value:balance,date,owed,min:a.type==="offset",save:value=>setAccountBalance(a,value,today)});
  }
  for(const a of state.assets){
    if(!["Cash","Super"].includes(a.category) || links.has("asset:"+a.id) || a.computed) continue;
    rows.push({label:a.what,value:a.amount,date:a.history?.at(-1)?.date,min:a.category==="Super",save(value){
      a.amount=value;
      appendHistorySnapshot(a.history ||= [],value,today);
    }});
  }
  for(const a of state.assets){
    if(a.category!=="Shares" || !a.quantity || a.computed) continue;
    const currency=MARKET_CURRENCY[a.market] || "AUD";
    rows.push({label:(a.symbol || a.what)+" · price per unit ("+currency+")",value:a.price,date:a.priceUpdated,min:true,price:true,
      unknownRate:currency!=="AUD" && !(state.fx?.usdAud>0),
      delta:value=>toAudAmount(a,Math.round(a.quantity*value*100)/100-(Number(a.amount)||0)),
      save(value){
        a.price=value;
        a.priceUpdated=today;
        a.amount=Math.round(a.quantity*value*100)/100;
        appendHistorySnapshot(a.history ||= [],a.amount,today);
        a.history.find(h=>h.date===today).price=value;
      }});
  }
  for(const p of state.properties){
    rows.push({label:p.what+" · property value",value:p.value,min:true,save(value){p.value=value;}});
  }
  const d=panel("Update balances",'<p>Record today’s balances. Enter debt as the amount owed. Only edited rows will be saved.</p><form>'+
    rows.map(r=>'<label class="manage-row"><span>'+esc(r.label)+(r.owed?' · owed':'')+'</span><input type="number" class="field-control" inputmode="decimal" step="'+(r.price?"any":".01")+'" '+
      (r.min?'min="0" ':'')+'value="'+(r.value==null?'':r.price ? Number(r.value) : Number(r.value).toFixed(2))+'"><small>'+
      (r.date ? 'Recorded '+esc(fmtDate(r.date,{year:true}))+(Date.parse(today)-Date.parse(r.date)>35*86400000?' · Check balance':'') : 'No date recorded')+'</small></label>').join("")+
    '<footer><output aria-live="polite"></output><button class="btn btn-primary" disabled>Save changes</button></footer></form>');
  const fields=[...d.querySelectorAll("input")];
  const edited=()=>rows.flatMap((r,i)=>fields[i].value!==fields[i].defaultValue || fields[i].dataset.confirmed ? [{r,value:fields[i].valueAsNumber}] : []);
  fields.forEach((field,i)=>{
    if(rows[i].price || rows[i].value==null || rows[i].date===today || !rows[i].date) return;
    const button=document.createElement("button");
    button.type="button";
    button.className="link-btn";
    button.textContent="Still current";
    button.onclick=e=>{
      e.preventDefault();
      field.dataset.confirmed=field.dataset.confirmed?"":"yes";
      button.textContent=field.dataset.confirmed?"✓ Confirmed today":"Still current";
      field.dispatchEvent(new Event("input",{bubbles:true}));
    };
    field.parentNode.querySelector("small").append(" · ",button);
  });
  const out=d.querySelector("output");
  d.oninput=()=>{
    const changes=edited();
    const valid=changes.length && changes.every(c=>Number.isSafeInteger(Math.round(c.value*100)));
    d.querySelector("footer button").disabled=!valid;
    const delta=changes.reduce((s,{r,value})=>s+(r.delta ? r.delta(value) : (value-Number(r.value||0))*(r.owed?-1:1)),0);
    out.textContent=valid ? changes.length+" edited · "+(changes.some(c=>c.r.unknownRate)?"Set an exchange rate for an AUD total":"Net change "+fmtCurrency2.format(delta)) : "Enter a balance for each edited row.";
  };
  d.querySelector("form").onsubmit=e=>{
    e.preventDefault();
    if(snapshot()!==before || localDateStr()!==today){out.textContent="The records or date changed. Reopen balances.";return;}
    const changes=edited();
    if(!changes.length || changes.some(c=>!Number.isSafeInteger(Math.round(c.value*100)))) return;
    if(saveBatch(keys,"Balances updated",()=>changes.every(({r,value})=>r.save(value)!==false))) d.close();
    else out.textContent="Couldn’t save. Check the linked accounts.";
  };
}
