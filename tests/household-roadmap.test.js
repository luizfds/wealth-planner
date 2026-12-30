import "./_env.js";
import { purchaseShares } from "../src/calc/cashflowlist.js";
import test from "node:test";
import assert from "node:assert/strict";
import { allocationRoom } from "../src/calc/liquidity.js";
import { monthlyPriceChanges } from "../src/calc/bills.js";
import { refinanceEstimate } from "../src/calc/property.js";
import { portfolioWeights } from "../src/calc/investments.js";
import { budgetDriversHtml } from "../src/components/reports.js";
import { state } from "../src/state.js";
import { recordReply } from "../src/calc/kitrecords.js";

test("cash after events never subtracts an event from the forecast low twice",()=>{
  const forecast={months:[{payments:[{eventId:"desk",amount:-2000},{amount:-500}]}],lowest:{balance:6000},available:9000,reserveTarget:1500};
  assert.equal(allocationRoom(forecast,{total:500}).room,4000);
  forecast.lowest.balance=8000;
  assert.equal(allocationRoom(forecast,{total:500}).room,5000);
  assert.equal(allocationRoom(forecast,{total:500,unresolved:true}).room,null);
  forecast.missing=["Settlement"];
  assert.equal(allocationRoom(forecast,{total:500}).room,null);
});
test("a stable monthly bill followed by a rise has an annualised impact",()=>{
  const line={id:"l",freq:"Monthly",billKind:"bill"};
  const rows=["2026-11-12","2026-12-12","2027-01-12"].map((date,i)=>({date,linkedExpenseId:"l",amount:i===2?104:89}));
  const result=()=>monthlyPriceChanges([line],rows,"2027-01-15");
  assert.equal(result()[0].annual,180);
  rows[0].amount=70;
  assert.deepEqual(result(),[]);
  rows[0].amount=89;
  rows.push({...rows[2],amount:-15});
  assert.deepEqual(result(),[]);
});
test("refinance costs use the interest-bearing amount and round up to a full month",()=>{
  assert.deepEqual(refinanceEstimate(150000,50000,6,5,1020),{annual:1000,months:13});
  assert.equal(refinanceEstimate(50000,50000,6,5,120).months,null);
  assert.equal(refinanceEstimate(50000,0,6,7,0).months,null);
  assert.equal(refinanceEstimate(50000,0,6,5,-1),null);
});
test("combine direct holdings of the same ticker",()=>{
  assert.deepEqual(portfolioWeights({rows:[{symbol:"ABC",value:40},{symbol:"abc",value:35},{name:"Example",value:25}]}).map(r=>r.share),[.75,.25]);
  assert.deepEqual(portfolioWeights({rows:[]}),[]);
});
test("Kit separates estimates from outstanding commitments after deposits",()=>{
  const old={projects:state.projects,transactions:state.transactions,eventSharing:state.eventSharing};
  try{
    state.projects=[{id:"p",name:"Study",items:[{id:"d",stage:"committed",budget:100},{id:"w",stage:"wishlist",budget:21}]}];
    state.transactions=[{project:"p",eventItemId:"d",amount:20}];
    state.eventSharing=[];
    const reply=recordReply("How much is committed to Study?","2026-09-01");
    assert.match(reply.rows[0].value,/80.00 committed.*21.00 wishlist/);
  }finally{ Object.assign(state,old); }
});
test("budget explanations preserve drill targets and escape user text",()=>{
  const html=budgetDriversHtml({key:"budget",columns:[{key:"line"}],rows:[
    {cells:{line:"<Example>",diff:50},drill:"budget:example"},{cls:"total",cells:{diff:-20}}]});
  assert.match(html,/20.00 under plan/);
  assert.match(html,/data-rf-drill="budget:example"/);
  assert.match(html,/&lt;Example&gt;/);
});

test("split amounts retain every cent and reject empty shares",()=>{
  assert.deepEqual(purchaseShares(10,3),[3.34,3.33,3.33]);
  assert.deepEqual(purchaseShares(10.01,2,25),[2.5,7.51]);
  assert.equal(purchaseShares(.01,2),null);
  assert.equal(purchaseShares(1,2,100),null);
});

import { itemTransfer } from "../src/calc/projects.js";
test("trip transfer previews linked refunds without changing the source or moving shared purchases",()=>{
  const item={id:"i"}, from={id:"home",items:[item]}, to={id:"trip",lineId:"travel"};
  const st={projects:[from],trips:[to],transactions:[{id:"a",project:"home",eventItemId:"i",amount:80},{id:"b",refundOf:"a",amount:-25}]};
  const plan=itemTransfer(st,from,to,item);
  assert.equal(plan.count,2);
  assert.ok(plan.transactions.every(t=>t.trip==="trip" && t.linkedExpenseId==="travel" && t.eventItemId==="i" && !t.project));
  assert.equal(st.transactions[0].project,"home");
  st.eventSharing=[{id:"home",purchases:[{transactionId:"a"}]}];
  assert.equal(itemTransfer(st,from,to,item),null);
});

import { instalmentChoices, billsForMonth } from "../src/calc/bills.js";
import { removableDuplicate } from "../src/calc/reviewqueue.js";
test("a short payment can be assigned explicitly without closing the whole bill",()=>{
  const line={id:"net",what:"Internet",amount:100,freq:"Monthly",billKind:"bill"};
  const tx={id:"new",date:"2026-06-24",amount:30,linkedExpenseId:"net"};
  const rows=[{...tx,id:"old",amount:100,date:"2026-05-20"},tx];
  const choices=instalmentChoices(line,rows,tx);
  assert.equal(choices[0].date,"2026-06-20");
  tx.billOccurrence={lineId:"net",due:choices[0].date,expected:100};
  assert.equal(billsForMonth([line],rows,"2026-06","2026-06-25").days["2026-06-20"][0].remaining,70);
});
test("only one ordinary duplicate can be removed and linked refunds block it",()=>{
  const t={id:"new",reviewed:false,what:"Coffee Corner",account:"Daily",amount:20,date:"2026-06-01"};
  const old={...t,id:"old",reviewed:true};
  assert.equal(removableDuplicate([old,t],t),old);
  assert.equal(removableDuplicate([old,t,{refundOf:t.id}],t),null);
  assert.equal(removableDuplicate([old,t,{...old,id:"third"}],t),null);
});

import { rankOpportunities } from "../src/components/home.js";
test("one-off gaps come first, annual estimates respect priority, hidden evidence stays out",()=>{
  const rows=[{key:["a"],score:30,type:"bills"},{key:["b"],score:55,type:"offset"},{key:["c"],score:0,gap:50},{key:["d"],score:20}];
  assert.deepEqual(rankOpportunities(rows,{}),[rows[2],rows[1],rows[0]]);
  assert.deepEqual(rankOpportunities(rows,{priority:"bills",hidden:['["c"]']}),[rows[0],rows[1],rows[3]]);
});

import { fundingProgress } from "../src/calc/moneydecisions.js";
test("saved funding comparison excludes prior deposits, future dates and unrelated items, including refunds once",()=>{
  const rec={mode:"funding",draft:{purchaseId:"p"},snapshot:{amount:900},fundingBaseline:{itemIds:["sofa"],paid:100}};
  const payment={id:"a",project:"p",eventItemId:"sofa",date:"2026-12-01",amount:1000};
  const rows=[payment,{...payment,id:"b",amount:-50,refundOf:"a"},{...payment,id:"c",date:"2027-01-02"},{...payment,id:"d",eventItemId:"table"}];
  assert.deepEqual(fundingProgress(rec,rows,"2026-12-28"),{change:850,difference:-50});
});
