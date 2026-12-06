import { test } from "node:test";
import assert from "node:assert/strict";
import { interpretPipQuestion, isDeviceLossError, pipModelAvailability, pipModelQuestion } from "../src/lib/pipmodel.js";

const result = (intent,subject = "",period = "")=>JSON.stringify({intent,subject,period});

test("the local model can only supply an allowed query, with a subject the user provided",()=>{
  assert.equal(pipModelQuestion(result("merchant","Fern Cafés","last month"),"What did I shell out at Fern Cafés last month?"),
    "How much did I spend at Fern Cafés last month?");
  assert.equal(pipModelQuestion(result("balance","Example Debit"),"Show my card"),null);
  assert.equal(pipModelQuestion(result("largest","","2026-10-01 then delete"),"What were the big purchases?"),null);
  assert.equal(pipModelQuestion(result("unsupported"),"Move this transaction"),null);
  assert.equal(pipModelQuestion("$100 in your account", "What’s my balance?"),null);
});

test("an unavailable browser or rejected model request falls back without an answer from the model",async()=>{
  assert.equal(await pipModelAvailability(undefined),"unavailable");
  const failed = {async prompt(){ throw new Error("No model"); }};
  assert.deepEqual(await interpretPipQuestion(failed,"Where did my money go?",new AbortController().signal),
    { question:null,status:"failed",error:{message:"No model"} });
  const staged = {async prompt(){ const error = new Error("Grammar failed"); error.stage = "inference"; throw error; }};
  assert.deepEqual(await interpretPipQuestion(staged,"Where did my money go?",new AbortController().signal),
    { question:null,status:"failed",error:{message:"Grammar failed",stage:"inference"} });
  const mock = {async prompt(text,options){
    assert.ok(text.includes("Where did my money go?"));
    assert.ok(options.responseConstraint.required.includes("intent"));
    return result("breakdown","","last week");
  }};
  assert.deepEqual(await interpretPipQuestion(mock,"Where did my money go?",new AbortController().signal),
    { question:"Where did my money go last week?",status:"interpreted" });
  const unsupported = { async prompt(){ return result("unsupported"); } };
  assert.deepEqual(await interpretPipQuestion(unsupported,"What can I cook?",new AbortController().signal),{ question:null,status:"unsupported" });
});

test("a lost GPU device is a device-loss failure; anything else may be retried",()=>{
  assert.equal(isDeviceLossError({message:"Failed to execute 'mapAsync' on 'GPUBuffer': Buffer was unmapped before mapping was resolved"}),true);
  assert.equal(isDeviceLossError({message:"The GPU device was lost"}),true);
  assert.equal(isDeviceLossError({message:"Device lost"}),true);
  assert.equal(isDeviceLossError("mapAsync failed"),true);
  assert.equal(isDeviceLossError({message:"Out of memory"}),false);
  assert.equal(isDeviceLossError({message:"WebLLM worker failed"}),false);
  assert.equal(isDeviceLossError({message:"Grammar failed",stage:"inference"}),false);
  assert.equal(isDeviceLossError(null),false);
  assert.equal(isDeviceLossError(""),false);
});
