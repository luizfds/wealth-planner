// Opt-in WebLLM provider for Ask Pip. The worker owns the model so it can stop a
// download immediately and release GPU resources without blocking the chat.
export const WEBLLM_DOWNLOAD_SIZE = "~300 MB";
// Limits requested by the pinned WebLLM runtime and used by these model shaders.
const REQUIRED_LIMITS = {
  maxBufferSize:256 * 1024 * 1024,
  maxStorageBufferBindingSize:128 * 1024 * 1024,
  maxComputeWorkgroupStorageSize:32 * 1024,
  maxStorageBuffersPerShaderStage:10,
  maxComputeInvocationsPerWorkgroup:256
};
const ASSETS = new URL("../../vendor/pip-webllm/v1/", import.meta.url);

export function webllmProvider({
  gpu = globalThis.navigator?.gpu,
  WorkerClass = globalThis.Worker,
  fetchAsset = globalThis.fetch
} = {}){
  let precision;
  return {
    async availability(){
      if(!gpu || !WorkerClass) return "unavailable";
      precision = null;
      try{
        const adapter = await gpu.requestAdapter();
        if(!adapter) return "unavailable";
        if(Object.entries(REQUIRED_LIMITS).some(([name, minimum])=>!(adapter.limits[name] >= minimum))) return "gpu-limits";
        precision = adapter.features.has("shader-f16") ? 16 : 32;
        const status = await fetchAsset(new URL("ready.json", ASSETS), { signal:AbortSignal.timeout(5000) });
        if(!status.ok || (await status.json()).version !== 1) return "assets-missing";
        return "downloadable";
      }catch{ return precision ? "assets-missing" : "unavailable"; }
    },
    create(opts){
      if(!precision) throw new Error("WebLLM device support has not been checked");
      return createWebLLMModel(WorkerClass, precision, opts);
    }
  };
}

async function createWebLLMModel(WorkerClass, precision, { signal, monitor, initialPrompts }){
  signal.throwIfAborted();
  const worker = new WorkerClass(new URL("./pipwebllmworker.js", import.meta.url), { type:"module" });
  let pending = null, closed = false, sequence = 0;
  const progress = new EventTarget();
  monitor?.(progress);
  const destroy = (reason = new Error("WebLLM stopped"))=>{
    if(closed) return;
    closed = true;
    worker.terminate();
    pending?.reject(reason);
  };
  worker.onmessage = ({data})=>{
    if(!pending || data.id !== pending.id) return;
    if(data.type === "progress"){
      const event = new Event("downloadprogress");
      Object.assign(event, { loaded: data.progress });
      progress.dispatchEvent(event);
    }else if(data.type === "error"){
      destroy(new Error(data.message));
    }else{
      pending.resolve(data.content);
    }
  };
  worker.onerror = ()=>destroy(new Error("Could not start the WebLLM worker"));
  worker.onmessageerror = ()=>destroy(new Error("Could not read the WebLLM response"));

  async function request(message, requestSignal){
    requestSignal.throwIfAborted();
    if(closed || pending) throw new Error("WebLLM cannot accept this request");
    const abort = ()=>destroy(requestSignal.reason);
    requestSignal.addEventListener("abort", abort, { once:true });
    try{
      return await new Promise((resolve,reject)=>{
        pending = { id:++sequence, resolve, reject };
        worker.postMessage({ ...message, id:pending.id });
      });
    }finally{
      pending = null;
      requestSignal.removeEventListener("abort", abort);
    }
  }

  try{
    await request({ type:"load", precision, system:initialPrompts[0].content }, signal);
  }catch(error){
    destroy(error);
    throw error;
  }
  return {
    get closed(){ return closed; },
    prompt(text, { responseConstraint, signal }){
      return request({ type:"prompt", text, schema:responseConstraint }, signal);
    },
    destroy
  };
}
