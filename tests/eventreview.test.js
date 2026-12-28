import test from "node:test";
import assert from "node:assert/strict";
import { allocatePayment,overlaps,applyImportItem,suggestedItem } from "../src/calc/eventreview.js";
import { itemSpending,projectSpent } from "../src/calc/projects.js";
import { splitPurchases } from "../src/calc/splitpurchases.js";

test("event allocation preserves bank identity and only replaces selected manual payments",()=>{
  const event={id:"home",items:[{id:"lamp"},{id:"desk"}]};
  const bank={id:"charge",date:"2026-11-01",project:"home",what:"Furniture Co City",matched:true,amount:100.05,eventItemId:"desk",receipts:[{id:"file"}]};
  const manual={...bank,id:"old",what:"Furniture Co",matched:false,amount:90,receipts:[]};
  const st={transactions:[bank,manual]};
  assert.deepEqual(overlaps(st,event,bank),[manual]);
  const parts=[{id:"desk",cents:9000},{id:"lamp",cents:1005}];
  assert.equal(allocatePayment(st,event,bank,parts.slice(1),[]),null);
  assert.equal(projectSpent(event,allocatePayment(st,event,bank,parts,[])),190.05);
  const rows=allocatePayment(st,event,bank,parts,[manual]);
  assert.equal(itemSpending(event,rows).get("desk"),9000);
  assert.equal(projectSpent(event,rows),100.05);
  assert.equal(splitPurchases(rows).get("charge").receipts.length,1);
  assert.equal(st.transactions.length,2);
  manual.receipts=[{id:"other"}];
  assert.equal(allocatePayment(st,event,bank,parts,[manual]),null);
});

function tolls(){
  const event={id:"coast",lineId:"travel",items:[{id:"toll",name:"Tolls"},{id:"food",name:"Food"}]};
  const charge={id:"new",date:"2026-11-08",trip:event.id,amount:10,what:"Linkt Sydney",account:"Card",reviewed:false};
  const history=[1,2,3].map(day=>({...charge,date:"2026-11-0"+day,id:"past"+day,eventItemId:"toll"}));
  return {event,charge,st:{trips:[event],transactions:history}};
}

test("import learns only from consistent earlier choices on distinct days in this event",()=>{
  const {event,charge,st}=tolls();
  assert.equal(suggestedItem(st,event,charge).item.name,"Tolls");
  assert.equal(suggestedItem(st,event,{...charge,id:undefined}).days,3);
  assert.equal(applyImportItem(st,charge),false);
  event.autoItems=true;
  const last=st.transactions.pop();
  st.transactions.push({...last,date:st.transactions[0].date});
  assert.equal(applyImportItem(st,charge),false);
  st.transactions.push({...last,id:"auto",autoEventItem:true});
  assert.equal(applyImportItem(st,charge),false);
  st.transactions.push({...last,id:"real"});
  const original={...charge};
  assert.equal(applyImportItem(st,charge),true);
  assert.deepEqual(charge,{...original,eventItemId:"toll",autoEventItem:true});
});

test("conflicts, general spending and protected payments suppress suggestions",()=>{
  const {event,charge,st}=tolls();
  for(const change of [{eventItemId:"food"},{eventGeneral:true},{splitGroup:"split"},{forProperty:"home"},{trip:"elsewhere"},{amount:-2},{date:"2026-10-01"}]){
    assert.equal(suggestedItem(st,event,{...charge,...change}),null);
  }
  st.transactions[0].eventItemId="food";
  assert.equal(suggestedItem(st,event,charge),null);
  st.transactions[0].eventGeneral=true;
  delete st.transactions[0].eventItemId;
  assert.equal(suggestedItem(st,event,charge),null);
});

test("posted charges flag delayed exact matches without automatically replacing or allocating them",()=>{
  const {event,charge,st}=tolls();
  event.autoItems=true;
  const manual={id:"manual",trip:event.id,eventItemId:"toll",date:"2026-11-05",amount:10,what:"LINKT Sydney",account:"Card"};
  st.transactions.push(manual);
  assert.deepEqual(overlaps(st,event,charge),[manual]);
  assert.equal(applyImportItem(st,charge),false);
  for(const change of [{account:"Cash"},{amount:10.01},{date:"2026-11-09"},{what:"Linkt Sydney extra"}]){
    assert.deepEqual(overlaps(st,event,{...charge,...change}),[]);
  }
  st.transactions.push(charge);
  const rows=allocatePayment(st,event,charge,[{id:"toll",cents:1000}],[manual]);
  assert.equal(rows.length,4);
  assert.equal(rows.at(-1).id,"new");
  assert.equal(st.transactions.length,5);
});
