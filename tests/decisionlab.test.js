import test from "node:test";
import assert from "node:assert/strict";
import { householdTimeline, reducedHours, compareSpending } from "../src/calc/decisionlab.js";
import { allocationRoom } from "../src/calc/liquidity.js";
import { merchantEvidence } from "../src/calc/reviewqueue.js";
import { matchesCashflowText } from "../src/calc/cashflowlist.js";
import { receiptRefs } from "../src/calc/receipts.js";
const inputs={startCash:12000,reserveTarget:3000,today:"2026-01-01",months:Array.from({length:6},(_,i)=>({month:i+1,year:2026,net:1000})),
  projects:[{id:"a",name:"Home",itemsOnly:true,items:[{id:"b",name:"Chair",stage:"wishlist",paymentDate:"2026-02-02",budget:500}]}],transactions:[]};
test("purchase is counted once and wishlists stay hypothetical",()=>{
  const snapshot=structuredClone(inputs);
  const [base,now,half,later]=compareSpending(inputs,{total:1000},2000);
  assert.deepEqual([base.room,now.room,half.room,later.room],[8000,6000,7000,8000]);
  assert.equal(compareSpending(inputs,{total:1000},2000,0,"all")[1].room,5500);
  assert.equal(compareSpending({...inputs,startCash:null},{total:0},2000)[0].room,null);
  assert.deepEqual(inputs,snapshot);
});
test("overlap limited to designated protected amounts",()=>{
  const f={available:9000,lowest:{balance:8000},reserveTarget:2000,events:[{cashToBring:800}]};
  assert.equal(allocationRoom(f,{total:4500,emergency:3000,settlement:1500}).room,4300);
});
test("work reduction estimates forgone super and progressive tax",()=>{
  const r=reducedHours(100000,20,2026);
  assert.equal(r.superLoss,2400);
  assert.ok(r.monthly>1000 && r.monthly<1500);
});
test("timeline includes dated project cash and financial year end",()=>{
  const rows=householdTimeline({}, {events:[],months:[{year:2026,month:6,payments:[{what:"Chair",eventId:"a",amount:-500,date:"2026-06-02"}]}]},"2026-01-01");
  assert.deepEqual(rows.map(r=>r.date),["2026-06-02","2026-06-30"]);
});
test("merchant changes exclude other accounts, event payments and unreviewed entries",()=>{
  const t={id:"a",what:"Coles",amount:100,date:"2026-04-01",account:"Main",reviewed:false};
  const p={...t,date:"2026-03-02",amount:10,id:"b",reviewed:true};
  const r=merchantEvidence([p,{...p,id:"c",account:"Card"},{...p,id:"d",project:"x"},{...p,id:"e",reviewed:false}],t);
  assert.deepEqual(r.eligible,[p]);
  assert.ok(r.unusual);
  assert.ok(matchesCashflowText({...t,label:t.what},"coles 100 main 2026-04"));
});
test("attachments on event items survive backup enumeration",()=>{
  assert.equal(receiptRefs({projects:[{items:[{receipts:[{id:"proof"}]}]}]})[0].id,"proof");
});

import { commonExposures, parseComposition } from "../src/calc/investments.js";
test("partial holdings are not extrapolated or counted twice for the same ETF",()=>{
  const assets=[{composition:"ASX:BHP 8, CBA 20"},{composition:"asx:bhp 10%"}];
  const rows=[{value:1000,symbol:"ONE",index:0},{value:100,symbol:"TWO",index:1}];
  assert.equal(commonExposures({rows},assets)[0].value,90);
  rows[1].symbol="ONE";
  assert.equal(commonExposures({rows},assets).length,0);
  assert.equal(parseComposition("A 91, B 10"),null);
  assert.equal(parseComposition("A 10, a 20"),null);
});

test("cancelled items keep actual payments and never return in wishlist scenarios",()=>{
  const copy=structuredClone(inputs);
  copy.projects[0].items[0].stage="cancelled";
  copy.transactions.push({project:"a",eventItemId:"b",date:"2025-12-02",amount:200});
  assert.equal(compareSpending(copy,{total:0},0,0,"all")[0].room,9000);
  assert.equal(copy.transactions[0].amount,200);
});

import { postingEvidence } from "../src/calc/bills.js";
test("shifted and changed bill uses a single recorded payment",()=>{
  const days={d:[{date:"2026-12-25",id:"a",paid:true,what:"Phone",amount:100}]};
  const tx={date:"2026-12-24",linkedExpenseId:"a",amount:80};
  const [e]=postingEvidence(days,[tx],"2026-12-31");
  assert.equal(e.delta,-20);
  assert.ok(e.shifted);
  assert.deepEqual(postingEvidence(days,[tx,tx],"2026-12-31"),[]);
  assert.deepEqual(postingEvidence(days,[],"2026-12-31"),[]);
});
