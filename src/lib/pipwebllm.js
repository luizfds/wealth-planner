// WebLLM as an alternative on-device interpreter for Pip — SPIKE, opt-in only (?webllm=1).
// It presents the same provider shape pipmodel.js expects — { availability, create } where
// create returns a model with prompt(text, { responseConstraint, signal }) and destroy() — so
// the Ask Pip wiring needs no second path, and Pip's answers stay computed locally as before.
//
// Loading: WebLLM is an npm package and this app has no build step, so the adapter loads it
// with a dynamic import of a pinned jsDelivr ESM bundle. No import-map entry: scripts/stamp.mjs
// rebuilds the map from src/ on every release and would wipe an external entry. The bundle is
// one 6.2 MB file; the model itself downloads from Hugging Face on first use and is cached by
// WebLLM in the browser's Cache Storage, so a second visit reuses it. The CSP in index.html
// allows exactly the hosts this needs — see the note there; 'wasm-unsafe-eval' is the price of
// the WASM runtime, and huggingface.co redirects weights to *.cdn.hf.co.
//
// Model: the spike loads Qwen2.5-0.5B-Instruct (276 MB first download, ~945 MB VRAM). The
// target size is the 1.5B (840 MB, ~1.6 GB VRAM) — same code path, only the id changes; the
// 0.5B is what a phone can actually try first. A model that small is a classifier here, not
// an answerer: it only turns a question into { intent, subject, period }, and pipModelQuestion
// still validates the result before Pip acts on it.
import { PIP_CLASSIFY_SYSTEM } from "./pipmodel.js";

export const WEBLLM_CDN_URL = "https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm";
export const WEBLLM_MODEL_ID = "Qwen2.5-0.5B-Instruct-q4f16_1-MLC";
export const WEBLLM_MODEL_ID_FULL = "Qwen2.5-1.5B-Instruct-q4f16_1-MLC";
const WEBLLM_MAX_TOKENS = 160;

// WebGPU is the gate: the API object existing is not enough — requestAdapter() returns null
// where there is no GPU (this headless VM, for one). The adapter is requested once, when Ask
// Pip opens, and released again immediately.
export async function webllmAvailability(gpu){
  if(!gpu || typeof gpu.requestAdapter !== "function") return "unavailable";
  try{
    const adapter = await gpu.requestAdapter();
    return adapter ? "downloadable" : "unavailable";
  }catch{ return "unavailable"; }
}

// A reply should be one JSON object, but a small model can pad it with chatter. Take the first
// balanced {...} block; anything else goes back untouched and pipModelQuestion rejects it.
export function extractJsonObject(text){
  const start = text.indexOf("{");
  if(start === -1) return text.trim();
  let depth = 0, inString = false, escaped = false;
  for(let i = start; i < text.length; i++){
    const ch = text[i];
    if(inString){ if(escaped) escaped = false; else if(ch === "\\") escaped = true; else if(ch === '"') inString = false; }
    else if(ch === '"') inString = true;
    else if(ch === "{") depth++;
    else if(ch === "}"){
      depth--;
      if(depth === 0) return text.slice(start, i + 1);
    }
  }
  return text.trim();
}

function loadWebLLM(){
  return import(/* webpackIgnore: true */ WEBLLM_CDN_URL);
}

export function webllmProvider(deps = {}){
  const loadModule = deps.loadModule || loadWebLLM;
  const gpu = deps.gpu !== undefined ? deps.gpu : globalThis.navigator?.gpu;
  const modelId = deps.modelId || WEBLLM_MODEL_ID;
  return {
    availability: ()=>webllmAvailability(gpu),
    create: opts=>createWebLLMModel(loadModule, modelId, opts)
  };
}

async function createWebLLMModel(loadModule, modelId, opts){
  const signal = opts?.signal;
  if(signal?.aborted) throw signal.reason ?? new Error("WebLLM load aborted");
  // pipmodel.js hands create a monitor callback; WebLLM reports progress through
  // initProgressCallback instead, so bridge the two: listeners registered here hear the
  // engine's progress as { loaded } on "downloadprogress", exactly as the built-in path does.
  const listeners = new Set();
  const monitor = { addEventListener: (type, fn)=>{ if(type === "downloadprogress") listeners.add(fn); } };
  opts?.monitor?.(monitor);
  const fire = loaded=>listeners.forEach(fn=>{ try{ fn({ loaded }); }catch{} });
  const webllm = await loadModule();
  if(signal?.aborted) throw signal.reason ?? new Error("WebLLM load aborted");
  const system = opts?.initialPrompts?.[0]?.content || PIP_CLASSIFY_SYSTEM;
  const engine = await webllm.CreateMLCEngine(modelId, {
    initProgressCallback: report=>fire(Math.max(0, Math.min(1, report.progress || 0)))
  });
  if(signal?.aborted){ try{ await engine.unload(); }catch{} throw signal.reason ?? new Error("WebLLM load aborted"); }
  return {
    async prompt(text, options){
      if(options?.signal?.aborted) throw options.signal.reason ?? new Error("WebLLM prompt aborted");
      let onAbort;
      // WebLLM completions take no signal; stopping is interruptGenerate, raced against the reply.
      const aborted = new Promise((_, reject)=>{
        onAbort = ()=>{
          try{ const p = engine.interruptGenerate(); if(p?.catch) p.catch(()=>{}); }catch{}
          reject(options.signal.reason ?? new Error("WebLLM prompt aborted"));
        };
        options?.signal?.addEventListener("abort", onAbort, { once: true });
      });
      try{
        const reply = await Promise.race([engine.chat.completions.create({
          messages: [{ role: "system", content: system }, { role: "user", content: text }],
          temperature: 0,
          max_tokens: WEBLLM_MAX_TOKENS,
          response_format: options?.responseConstraint
            ? { type: "json_object", schema: JSON.stringify(options.responseConstraint) }
            : { type: "json_object" }
        }), aborted]);
        const content = reply?.choices?.[0]?.message?.content;
        if(typeof content !== "string" || !content) throw new Error("WebLLM returned no text");
        return extractJsonObject(content);
      }finally{
        options?.signal?.removeEventListener("abort", onAbort);
      }
    },
    destroy(){
      try{ const p = engine.unload(); if(p?.catch) p.catch(()=>{}); }catch{}
    }
  };
}
