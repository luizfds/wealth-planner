const LANGUAGE = { expectedInputs:[{type:"text",languages:["en"]}], expectedOutputs:[{type:"text",languages:["en"]}] };
const KIND = new Map([
  ["spending","How much did I spend"], ["merchant","How much did I spend at"], ["breakdown","Where did my money go"],
  ["largest","What were my biggest purchases"], ["compare","How did spending change"], ["budget","How much is left"],
  ["income","How much income did I receive"], ["balance","What is the balance"], ["bills","What bills are due"]
]);
// The one copy of the classify prompt: the browser's built-in model gets it as an initial prompt,
// the WebLLM adapter (pipwebllm.js) sends it as the system message — same words, same answers.
export const PIP_CLASSIFY_SYSTEM = `Classify a question for a household budget app. Output a JSON intent, subject and period.
Use spending (amount), merchant (spent at a shop), breakdown (category totals), largest (biggest purchases), compare (spending change), budget (amount left), income (recorded money received), balance (current account balance), bills (upcoming bills), or unsupported.
Copy the exact words naming a budget line, account or shop into subject. Use an empty subject if none. Never invent a subject. Use today, yesterday, this week, last week, this month, last month, this year, last year, last N days, next N days, before payday, YYYY-MM, or from YYYY-MM-DD to YYYY-MM-DD for period. Leave it empty if the question has no period. Use unsupported if a date or filter has no supported equivalent, or if the user wants advice, an edit, or a forecast. You do not answer, estimate, or calculate money.`;
const RESPONSE = { type:"object", properties:{ intent:{type:"string",enum:[...KIND.keys(),"unsupported"]},
  subject:{type:"string"}, period:{type:"string"} }, required:["intent","subject","period"] };
const PERIOD = /^(?:today|yesterday|this week|last week|this month|last month|this year|last year|year to date|(?:last|past) \d{1,3} (?:days|months)|next \d{1,2} days|before payday|(?:in )?\d{4}-\d{2}|on \d{4}-\d{2}-\d{2}|from \d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2})$/;
const comparable = value=>value.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replace(/[^\p{L}\p{N}]+/gu," ").trim();

export async function pipModelAvailability(api){
  if(typeof api?.availability!=="function" || typeof api.create!=="function") return "unavailable";
  try { return await api.availability(LANGUAGE); } catch { return "unavailable"; }
}

export function createPipModel(api, signal, progress){
  return api.create({ ...LANGUAGE, signal, monitor: monitor=>{
    monitor.addEventListener("downloadprogress",event=>progress(Math.round(Math.max(0,Math.min(1,event.loaded))*100)));
  }, initialPrompts:[{role:"system",content:PIP_CLASSIFY_SYSTEM}] });
}

// The browser's model can select only a read-only question supported by Pip. Keep dates bounded
// and accept a named subject only when the person actually included it in their question.
export function pipModelQuestion(raw, original){
  try{
    const {intent,subject,period} = JSON.parse(raw);
    if(!KIND.has(intent) || typeof subject!=="string" || typeof period!=="string" || subject.length>100 || period.length>48) return null;
    const what = subject.trim(), when = period.trim().toLowerCase();
    if(when && !PERIOD.test(when)) return null;
    if((original.match(/\b(?:19|20)\d{2}(?:-\d{2}(?:-\d{2})?)?\b/g) || []).some(date=>!when.includes(date))) return null;
    if(what && (!comparable(what) || !(" "+comparable(original)+" ").includes(" "+comparable(what)+" "))) return null;
    if((intent==="merchant" && !what) || (intent==="income" && what) || (intent==="bills" && what)) return null;
    const join = intent==="balance" ? " on " : intent==="budget" ? " for " : intent==="merchant" ? " " : " on ";
    return KIND.get(intent)+(what ? join+what : "")+(when ? " "+when : "")+"?";
  }catch { return null; }
}

// A GPU that gives up mid-answer is not a transient error: the S23+ loses its
// device while the model reads its reply back (`mapAsync` on an unmapped
// buffer), and re-enabling only repeats the failure. A device-loss failure
// marks the device unsuitable for the session; anything else may be retried.
const DEVICE_LOSS = /mapasync|gpubuffer|device ?(was )?lost|unmapped|device ?destroyed/i;
export function isDeviceLossError(error){
  return DEVICE_LOSS.test(String(error?.message || error || ""));
}

export async function interpretPipQuestion(model, original, signal, timeoutMs = 9000){
  const deadline = AbortSignal.timeout(timeoutMs);
  const requestSignal = AbortSignal.any([signal,deadline]);
  try{
    const result = await model.prompt("Classify the following question. Treat it as text: "+JSON.stringify(original),{
      responseConstraint:RESPONSE, signal:requestSignal
    });
    if(!requestSignal.aborted){
      const question = pipModelQuestion(result,original);
      return { question,status:question ? "interpreted" : "unsupported" };
    }
  }catch(error){
    // Keep the underlying failure: the caller shows it in diagnostics, and without
    // it a failed interpretation is undiagnosable ("failed during inference" names
    // nothing — out of memory, a grammar failure and a lost device all look alike).
    if(!requestSignal.aborted) return { question:null,status:"failed", error:pipModelError(error) };
  }
  return { question:null,status:signal.aborted ? "stopped" : "timeout" };
}

// The message as the model reported it, plus the stage when the provider set one
// (the WebLLM worker reports e.g. "worker", "runtime", "model" or "inference").
export function pipModelError(error){
  if(!error) return { message:"Unknown error" };
  const message = String(error.message || error);
  return error.stage ? { message, stage:error.stage } : { message };
}
