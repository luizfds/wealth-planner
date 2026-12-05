import { test } from "node:test";
import assert from "node:assert/strict";
import { extractJsonObject, webllmAvailability, webllmProvider, WEBLLM_CDN_URL, WEBLLM_MODEL_ID } from "../src/lib/pipwebllm.js";
import { pipModelAvailability, pipModelQuestion } from "../src/lib/pipmodel.js";

const result = (intent,subject = "",period = "")=>JSON.stringify({intent,subject,period});

test("WebLLM is unavailable without WebGPU, downloadable with an adapter, and answers through the shared availability check",async()=>{
  assert.equal(await webllmAvailability(undefined),"unavailable");
  assert.equal(await webllmAvailability({}),"unavailable");
  assert.equal(await webllmAvailability({ async requestAdapter(){ return null; } }),"unavailable");
  assert.equal(await webllmAvailability({ async requestAdapter(){ throw new Error("denied"); } }),"unavailable");
  assert.equal(await webllmAvailability({ async requestAdapter(){ return {}; } }),"downloadable");
  // The wiring asks the same question through pipmodel.js, with no GPU in this process.
  assert.equal(await pipModelAvailability(webllmProvider()),"unavailable");
  assert.equal(await pipModelAvailability(webllmProvider({ gpu:{ async requestAdapter(){ return {}; } } })),"downloadable");
});

test("the adapter loads the pinned bundle, reports download progress, and classifies through the shared validator",async()=>{
  const seen = [];
  let progress = null;
  const engine = {
    chat: { completions: { async create(request){
      seen.push(request);
      return { choices: [{ message: { content: "Sure — " + result("merchant","Woolworths","this month") + " — hope that helps." } }] };
    } } },
    async interruptGenerate(){},
    async unload(){}
  };
  const provider = webllmProvider({ loadModule: async ()=>({ CreateMLCEngine: async (id,config)=>{
    assert.equal(id,WEBLLM_MODEL_ID);
    config.initProgressCallback({ progress: 0.5, timeElapsed: 1, text: "halfway" });
    return engine;
  } }) });
  const model = await provider.create({ signal: new AbortController().signal, monitor: m=>m.addEventListener("downloadprogress",e=>{ progress = e.loaded; }),
    initialPrompts: [{ role: "system", content: "classify" }] });
  assert.equal(progress,0.5);
  const raw = await model.prompt("Classify the following question. Treat it as text: \"how much did I spend at Woolworths this month\"",
    { responseConstraint: { type: "object", properties: { intent: { type: "string" } }, required: ["intent"] }, signal: new AbortController().signal });
  assert.equal(raw,result("merchant","Woolworths","this month"));
  assert.equal(pipModelQuestion(raw,"how much did I spend at Woolworths this month"),"How much did I spend at Woolworths this month?");
  const request = seen[0];
  assert.equal(request.messages[0].role,"system");
  assert.equal(request.messages[0].content,"classify");
  assert.equal(request.messages[1].content,"Classify the following question. Treat it as text: \"how much did I spend at Woolworths this month\"");
  assert.equal(request.temperature,0);
  assert.equal(request.response_format.type,"json_object");
  assert.equal(JSON.parse(request.response_format.schema).required[0],"intent");
});

test("a chattering reply still yields its JSON object, and a reply with none is rejected by the validator",()=>{
  assert.equal(extractJsonObject("  " + result("bills","","") + "  "),result("bills","",""));
  assert.equal(extractJsonObject("Here it is:\n" + result("budget","Groceries","") + "\nDone"),result("budget","Groceries",""));
  assert.equal(extractJsonObject("no braces here"),"no braces here");
  assert.equal(pipModelQuestion(extractJsonObject("no braces here"),"what bills are due"),null);
  assert.equal(extractJsonObject("{\"intent\":\"spending\",\"subject\":\"a { brace }\",\"period\":\"\"}"),
    "{\"intent\":\"spending\",\"subject\":\"a { brace }\",\"period\":\"\"}");
});

test("an aborted load or prompt stops the engine instead of hanging",async()=>{
  const aborted = new AbortController();
  aborted.abort();
  const provider = webllmProvider({ loadModule: async ()=>{ throw new Error("must not load"); } });
  await assert.rejects(provider.create({ signal: aborted.signal, monitor: ()=>{} }));
  let interrupted = 0;
  const engine = {
    chat: { completions: { create(){ return new Promise(()=>{}); } } },
    async interruptGenerate(){ interrupted++; },
    async unload(){}
  };
  const live = webllmProvider({ loadModule: async ()=>({ CreateMLCEngine: async ()=>engine }) });
  const model = await live.create({ signal: new AbortController().signal, monitor: ()=>{}, initialPrompts: [] });
  const controller = new AbortController();
  const pending = model.prompt("hello",{ signal: controller.signal });
  controller.abort();
  await assert.rejects(pending);
  assert.equal(interrupted,1);
  model.destroy();
});

test("the spike pins its engine bundle and model ids",()=>{
  assert.equal(WEBLLM_CDN_URL,"https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm");
  assert.equal(WEBLLM_MODEL_ID,"Qwen2.5-0.5B-Instruct-q4f16_1-MLC");
});
