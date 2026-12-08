import { test } from "node:test";
import assert from "node:assert/strict";
import { clearPipConversation, loadPipConversation, parsePipConversation, pipConversationFingerprint, savePipConversation, serializePipConversation } from "../src/lib/pipconversation.js";

const state = { shared:[{id:"a"},{id:"b"}], accounts:[{name:"Everyday"},{name:"Credit Card"}], income:[{id:"pay"}], scenarios:["Renting"] };
const fingerprint = pipConversationFingerprint(state);
const conversation = { messages:[{question:"How much did I spend on Groceries this month?",
    answer:{title:"$311.01 spent · Groceries",detail:"1 Dec to 6 Dec 2026."},interpreted:"",method:""}],
  context:{intent:"spending",month:"2026-12",scope:null,account:null,previous:null,window:null},
  clarification:null, lastSource:{kind:"transactions",from:"2026-12-01",to:"2026-12-06"}, budgetContext:null };
const store = ()=>{
  const data = new Map();
  return { getItem:key=>data.has(key) ? data.get(key) : null, setItem:(key,value)=>data.set(key,value), removeItem:key=>data.delete(key) };
};

test("a Pip conversation round-trips through session storage and restores its pending question",()=>{
  const storage = store();
  assert.equal(savePipConversation(storage,conversation,fingerprint),true);
  assert.deepEqual(loadPipConversation(storage,fingerprint),conversation);
  // A pending clarification survives with it.
  const pending = {...conversation,clarification:{kind:"date",stem:"What did I spend at Glimmer Café",weekday:1,prior:null},
    messages:[...conversation.messages,{question:"What did I spend at Glimmer Café on Monday?",
      answer:{title:"Which Monday?",detail:"Reply with the date."},interpreted:"",method:""}]};
  assert.equal(savePipConversation(storage,pending,fingerprint),true);
  assert.equal(loadPipConversation(storage,fingerprint).clarification.kind,"date");
  clearPipConversation(storage);
  assert.equal(loadPipConversation(storage,fingerprint),null);
});

test("a Pip conversation from another household, or damaged data, does not restore",()=>{
  const other = pipConversationFingerprint({...state,shared:[{id:"x"}]});
  const raw = serializePipConversation(conversation,fingerprint);
  assert.equal(parsePipConversation(raw,other),null);
  assert.equal(parsePipConversation("not json",fingerprint),null);
  assert.equal(parsePipConversation(JSON.stringify({...JSON.parse(raw),messages:"nope"}),fingerprint),null);
  assert.equal(parsePipConversation(JSON.stringify({...JSON.parse(raw),messages:[{question:1,answer:{title:"x",detail:"y"}}]}),fingerprint),null);
  assert.equal(parsePipConversation(JSON.stringify({...JSON.parse(raw),context:"nope"}),fingerprint),null);
  // A storage that throws never takes the conversation down with it.
  const broken = { getItem(){ throw new Error("denied"); }, setItem(){ throw new Error("denied"); }, removeItem(){ throw new Error("denied"); } };
  assert.equal(savePipConversation(broken,conversation,fingerprint),false);
  assert.equal(loadPipConversation(broken,fingerprint),null);
  clearPipConversation(broken);
});

test("Pip restores history only for the same ledger and scenario", () => {
  const household = { ...state, scenarios:["Renting","Buying"], transactions:[{ id:"tx", amount:50 }] };
  const fingerprint = pipConversationFingerprint(household,"Renting");
  const raw = serializePipConversation(conversation,fingerprint);
  assert.equal(parsePipConversation(raw,pipConversationFingerprint(household,"Buying")),null);
  const other = { ...household, transactions:[{ id:"tx", amount:500 }] };
  assert.equal(parsePipConversation(raw,pipConversationFingerprint(other,"Renting")),null);
  assert.deepEqual(parsePipConversation(raw,fingerprint),conversation);
  const navigated = { ...household, activePage:"expenses", expensesSub:"spending", activity:[{ what:"Opened spending" }] };
  assert.deepEqual(parsePipConversation(raw,pipConversationFingerprint(navigated,"Renting")),conversation);
});
