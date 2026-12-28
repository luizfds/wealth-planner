import test from "node:test";
import assert from "node:assert/strict";
import { allocatePayment,overlaps } from "../src/calc/eventreview.js";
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
