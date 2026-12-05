// Loaded only after consent. This worker has no access to the planner state.
const ASSETS = new URL("../../vendor/pip-webllm/v1/", import.meta.url);
const REVISION = {
  16:"32ff081fe7e4dfe4ffb167b94c66fdf11e02b8ad",
  32:"8e6ec5f417c7d0e1414703ef619b8a24686e3ab0"
};
const MAX_TOKENS = 128;
let engine, system;

self.addEventListener("message",async ({data})=>{
  let stage = "inference";
  try{
    if(data.type === "load"){
      stage = "runtime";
      const { CreateMLCEngine,hasModelInCache } = await import(new URL("webllm.mjs", ASSETS).href);
      const { precision, id } = data;
      const modelId = "Qwen2.5-0.5B-Instruct-q4f"+precision+"_1-MLC";
      const appConfig = { cacheBackend:"indexeddb", model_list:[{
        model_id:modelId,
        model:new URL("models/f"+precision+"/resolve/"+REVISION[precision]+"/", ASSETS).href,
        model_lib:new URL("qwen-0.5b-f"+precision+".wasm", ASSETS).href,
        required_features:precision === 16 ? ["shader-f16"] : [],
        overrides:{ context_window_size:1024 }
      }] };
      const cached = await hasModelInCache(modelId,appConfig).catch(()=>null);
      stage = "model";
      system = data.system;
      engine = await CreateMLCEngine(modelId, {
        appConfig,
        initProgressCallback: report=>self.postMessage({ type:"progress", id, progress:report.progress || 0 })
      });
      self.postMessage({ type:"ready", id, content:{cached} });
    }else if(data.type === "prompt"){
      const reply = await engine.chat.completions.create({
        messages:[{ role:"system", content:system },{ role:"user", content:data.text }],
        response_format:{ type:"json_object", schema:JSON.stringify(data.schema) },
        temperature:0,
        max_tokens:MAX_TOKENS
      });
      const content = reply?.choices?.[0]?.message?.content || "";
      self.postMessage({ type:"answer", id:data.id, content });
    }
  }catch(error){
    self.postMessage({ type:"error", id:data.id, stage, message:String(error?.message || error) });
  }
});
