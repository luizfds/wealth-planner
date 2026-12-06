import { test } from "node:test";
import assert from "node:assert/strict";
import { webllmProvider } from "../src/lib/pipwebllm.js";
import { createPipModel, interpretPipQuestion, pipModelAvailability } from "../src/lib/pipmodel.js";

function fixture(features = [], overrides = {}){
  const limits = {
    maxBufferSize:268435456,
    maxStorageBufferBindingSize:134217728,
    maxComputeWorkgroupStorageSize:32768,
    maxStorageBuffersPerShaderStage:10,
    maxComputeInvocationsPerWorkgroup:256,
    ...overrides
  };
  const state = { staged:true, workers:[], checks:0 };
  class MockWorker {
    constructor(url, options){
      this.url = url;
      this.options = options;
      this.messages = [];
      this.terminations = 0;
      state.workers.push(this);
    }
    postMessage(message){ this.messages.push(message); }
    reply(data){ this.onmessage({data:{ id:this.messages.at(-1).id, ...data }}); }
    terminate(){ this.terminations++; }
  }
  const provider = webllmProvider({
    gpu:{ requestAdapter:async ()=>({ features:new Set(features), limits }) },
    WorkerClass:MockWorker,
    fetchAsset:async url=>{
      assert.match(url.pathname,/\/vendor\/pip-webllm\/v1\/ready\.json$/);
      state.checks++;
      return { ok:state.staged, json:async ()=>({ version:1 }) };
    }
  });
  return { state, provider };
}

test("WebLLM falls back without an adapter or staged assets and checks no large files before consent",async ()=>{
  const stub = { WorkerClass:class {}, fetchAsset:()=>{ assert.fail("checked assets without an adapter"); } };
  assert.equal(await pipModelAvailability(webllmProvider({ ...stub, gpu:{} })), "unavailable");
  assert.equal(await pipModelAvailability(webllmProvider({ ...stub, gpu:{ requestAdapter:async ()=>null } })), "unavailable");
  const { provider, state } = fixture();
  state.staged = false;
  assert.equal(await pipModelAvailability(provider), "assets-missing");
  state.staged = true;
  assert.equal(await pipModelAvailability(provider), "downloadable");
  assert.equal(state.checks,2);
  assert.equal(state.workers.length,0);
});

test("an adapter below the WebLLM workgroup minimum is rejected before checking or downloading assets",async ()=>{
  const { provider, state } = fixture(["shader-f16"],{ maxComputeWorkgroupStorageSize:16384 });
  assert.equal(await pipModelAvailability(provider), "gpu-limits");
  assert.deepEqual(provider.failedLimit,{name:"maxComputeWorkgroupStorageSize",required:32768,available:16384});
  assert.equal(state.checks,0);
  assert.equal(state.workers.length,0);
});

for(const precision of [16,32]){
  test("WebLLM chooses f"+precision+" and interprets via the shared planner validator",async ()=>{
    const { provider, state } = fixture(precision===16 ? ["shader-f16"] : []);
    await pipModelAvailability(provider);
    const controller = new AbortController();
    let progress;
    const pending = createPipModel(provider,controller.signal,percent=>{ progress = percent; });
    const worker = state.workers[0];
    assert.match(worker.url.pathname,/\/src\/lib\/pipwebllmworker\.js$/);
    assert.equal(worker.options.type,"module");
    assert.equal(worker.messages[0].precision,precision);
    worker.reply({ type:"progress", progress:0.5 });
    assert.equal(progress,50);
    worker.reply({ type:"ready" });
    const model = await pending;
    const answer = interpretPipQuestion(model,"What did I shell out over at Woolworths?",controller.signal);
    assert.match(worker.messages[1].text,/What did I shell out over at Woolworths/);
    assert.ok(worker.messages[1].schema.properties.intent.enum.includes("merchant"));
    worker.reply({ type:"answer", content:'{"intent":"merchant","subject":"Woolworths","period":"this month"}' });
    assert.deepEqual(await answer,{ question:"How much did I spend at Woolworths this month?",status:"interpreted" });
    model.destroy();
    assert.equal(worker.terminations,1);
  });
}

test("stopping setup terminates the worker, allows a retry, and ignores late progress",async ()=>{
  const { provider, state } = fixture();
  await pipModelAvailability(provider);
  const controller = new AbortController();
  const pending = createPipModel(provider,controller.signal,()=>assert.fail("unexpected progress"));
  const stopped = state.workers[0];
  controller.abort();
  await assert.rejects(pending,{ name:"AbortError" });
  stopped.reply({ type:"progress", progress:0.9 });
  assert.equal(stopped.terminations,1);
  const retry = createPipModel(provider,new AbortController().signal,()=>{});
  const worker = state.workers[1];
  worker.reply({ type:"ready" });
  (await retry).destroy();
  assert.equal(worker.terminations,1);
});

test("cancelling a prompt terminates the worker and leaves the built-in fallback available",async ()=>{
  const { provider, state } = fixture();
  await pipModelAvailability(provider);
  const controller = new AbortController();
  const pending = createPipModel(provider,controller.signal,()=>{});
  const worker = state.workers[0];
  worker.reply({ type:"ready" });
  const model = await pending;
  const result = interpretPipQuestion(model,"What did I shell out over at Woolworths?",controller.signal);
  controller.abort();
  assert.deepEqual(await result,{ question:null,status:"stopped" });
  assert.equal(model.closed,true);
  assert.equal(worker.terminations,1);
});

test("a worker error during inference reaches the caller with its message and stage",async ()=>{
  const { provider, state } = fixture(["shader-f16"]);
  await pipModelAvailability(provider);
  const controller = new AbortController();
  const pending = createPipModel(provider,controller.signal,()=>{});
  const worker = state.workers[0];
  worker.reply({ type:"ready", content:{ cached:true } });
  const model = await pending;
  const result = interpretPipQuestion(model,"What did I shell out over at Woolworths?",controller.signal);
  worker.reply({ type:"error", stage:"inference", message:"Failed to initialize the grammar matcher" });
  assert.deepEqual(await result,{ question:null,status:"failed",
    error:{ message:"Failed to initialize the grammar matcher", stage:"inference" } });
  assert.equal(model.closed,true);
  assert.equal(worker.terminations,1);
});
