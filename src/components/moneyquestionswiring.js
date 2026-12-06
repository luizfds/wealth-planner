import { state } from "../state.js";
import { answerMoneyQuestion, answerPipBudgetTrial, answerPipCommand, answerPipQuestion, groundPipInterpretation } from "../calc/moneyquestions.js";
import { pipConversationReply, readPipCommand } from "../calc/pipcommands.js";
import { currentScenario } from "../calc/engine.js";
import { householdYearBasis, periodsOf, resolveSharedAmount, selectedMonth, selectedYearWindow, yearStartOf } from "../calc/ledger.js";
import { incomeTargets } from "../calc/received.js";
import { localDateStr } from "../lib/format.js";
import { createPipModel, interpretPipQuestion, pipModelAvailability } from "../lib/pipmodel.js";
import { PIP_WEBLLM_KEY, WEBLLM_DOWNLOAD_SIZE, pipWebLLMEnabled, webllmProvider } from "../lib/pipwebllm.js";
import { overlayOpen, pushActiveOverlay, requestCloseActiveOverlay } from "../lib/overlaystack.js";
import { budgetLineItems } from "./expenses.js";
import { showExpensesSubpage, showPage } from "./nav.js";
import { applyPeriod } from "./period.js";
import { openFilteredTransactions } from "./spendingwiring.js";
import { wirePipCommandMenu } from "./pipcommandmenu.js";

const SOURCE_LABELS = { transactions:"See transactions", budget:"Open Budget", bills:"Open Bills", income:"Open Income", accounts:"Open Accounts" };
const PIP_MODEL_KEY = "wealthPlanner.pipLocalModel";

function append(parent, tag, text, className){
  const node = document.createElement(tag);
  if(className) node.className = className;
  if(text) node.textContent = text;
  parent.append(node);
  return node;
}

function phoneTestPanel(modelRow){
  const panel = append(modelRow,"details",null,"money-questions-diagnostics");
  append(panel,"summary","Phone test details");
  const list = append(panel,"dl");
  const values = {};
  for(const label of ["Variant","Setup","Weights","Last answer"]){
    const row = append(list,"div");
    append(row,"dt",label);
    values[label] = append(row,"dd","—");
  }
  return (label,text)=>{ values[label].textContent = text; };
}

const seconds = ms=>(ms/1000).toFixed(1)+" s";
const limitLabel = {
  maxBufferSize:"Buffer size",
  maxStorageBufferBindingSize:"Storage buffer binding size",
  maxComputeWorkgroupStorageSize:"Workgroup storage",
  maxStorageBuffersPerShaderStage:"Storage buffers per shader",
  maxComputeInvocationsPerWorkgroup:"Invocations per workgroup"
};

function openSource(source){
  if(source.kind === "transactions"){
    return openFilteredTransactions({ direction:source.direction || "out", from:source.from, to:source.to,
      line:source.line || "", category:source.category || "", account:source.account || "", text:source.text || "", merchant:source.merchant || "" });
  }
  if(source.kind === "accounts") return showPage("accounts");
  if(source.month) applyPeriod(yearStartOf(householdYearBasis(),source.month),source.month);
  else if(source.kind === "bills") applyPeriod(null,"");
  showExpensesSubpage(source.kind);
  const target = document.getElementById("expensesSub-"+source.kind);
  target?.setAttribute("tabindex","-1");
  target?.focus({preventScroll:true});
}

// Conversation state belongs to this app session, including while the dialog is closed.
const PIP_HISTORY_LIMIT = 12;
let conversation = null;
function newConversation(){
  return { household:state, scenario:currentScenario(), messages:[], context:null, budgetContext:null, clarification:null, lastSource:null };
}

function openMoneyQuestions(opener){
  if(overlayOpen() || document.querySelector("dialog[open]")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "app-dialog money-questions";
  dialog.setAttribute("aria-labelledby","moneyQuestionsTitle");
  dialog.innerHTML = '<div class="money-questions-head"><h2 id="moneyQuestionsTitle"><span class="pip-avatar" aria-hidden="true"></span>Ask Pip</h2>' +
    '<button type="button" class="icon-btn" data-money-question-close aria-label="Close Ask Pip">✕</button></div>' +
    '<p class="money-questions-private">Questions and answers stay on this device.</p>' +
    '<div class="money-questions-log" role="log" aria-label="Conversation" tabindex="0">' +
    '<p class="money-question-intro">Hi! What’s on your mind about your money?</p></div>' +
    '<div class="money-questions-model" hidden><button class="link-btn" type="button" data-pip-model>Enable local model</button><small role="status"></small></div>' +
    '<section id="pipCommands" class="pip-commands" aria-label="Pip commands" hidden><h3>Commands</h3>' +
    '<p class="visually-hidden" role="status"></p><ul></ul>' +
    '<div data-pip-no-commands hidden><p>No matching commands.</p><button type="button" class="link-btn">Show all commands</button></div></section>' +
    '<form class="money-questions-form"><button type="button" class="btn btn-ghost pip-command-toggle" data-pip-commands aria-label="Browse commands" ' +
    'aria-expanded="false" aria-controls="pipCommands" title="Browse commands (/)">/</button>' +
    '<label for="moneyQuestionInput" class="visually-hidden">Your question</label>' +
    '<input id="moneyQuestionInput" class="field-control" placeholder="Message Pip" maxlength="240" required autocomplete="off">' +
    '<button type="submit" class="btn btn-primary">Send</button></form>';
  const log = dialog.querySelector("[role=log]");
  const form = dialog.querySelector("form");
  const input = form.querySelector("input");
  const send = form.querySelector('button[type="submit"]');
  const menu = wirePipCommandMenu(dialog,input);
  const modelRow = dialog.querySelector(".money-questions-model");
  const modelButton = modelRow.querySelector("button");
  const modelStatus = modelRow.querySelector("[role=status]");
  // The setting chooses the interpreter. The model download still needs a separate click.
  const useWebLLM = pipWebLLMEnabled();
  const modelApi = useWebLLM ? webllmProvider() : globalThis.LanguageModel;
  const testDetail = useWebLLM ? phoneTestPanel(modelRow) : null;
  testDetail?.("Setup","Checking device support");
  const modelName = useWebLLM ? "WebLLM model" : "local model";
  const enableLabel = "Enable " + modelName + (useWebLLM ? " · " + WEBLLM_DOWNLOAD_SIZE : "");
  const readyLabel = useWebLLM ? "WebLLM ready · runs on this device" : "Local model ready";
  modelButton.textContent = enableLabel;
  const alive = new AbortController();
  let model = null, download = null, busy = false;
  let nextSource = null;
  if(conversation?.household!==state || conversation.scenario!==currentScenario()) conversation = newConversation();
  const close = ()=>requestCloseActiveOverlay();
  if(useWebLLM) window.addEventListener("storage",event=>{
    if((event.key === PIP_WEBLLM_KEY || event.key === null) && !pipWebLLMEnabled()) close();
  },{signal:alive.signal});

  async function enableModel(){
    download = new AbortController();
    const signal = AbortSignal.any([alive.signal,download.signal]);
    modelButton.disabled = !useWebLLM;
    if(useWebLLM) modelButton.textContent = "Stop setup";
    modelStatus.textContent = "Preparing your browser’s local model…";
    testDetail?.("Setup","Loading model");
    testDetail?.("Weights","Checking cache");
    try{
      const ready = await createPipModel(modelApi,signal,percent=>{
        modelStatus.textContent = "Preparing the local model · "+percent+"%";
      });
      if(signal.aborted){ ready.destroy(); return; }
      model = ready;
      if(!useWebLLM) try { localStorage.setItem(PIP_MODEL_KEY,"1"); } catch {}
      modelButton.textContent = "Disable " + modelName;
      modelStatus.textContent = readyLabel;
      if(testDetail){
        testDetail("Setup","Ready in "+seconds(ready.load.milliseconds));
        const cached = ready.load.cached;
        testDetail("Weights",cached === true ? "Reused cached weights" : cached === false ? "Downloaded missing weights" : "Cache status unavailable");
      }
    }catch(error){
      if(testDetail){
        const step = {worker:"Starting worker",runtime:"Loading runtime",model:"Preparing weights and GPU"};
        const failedStep = signal.aborted ? "Stopped" : (step[error?.stage] || "Starting setup")+" failed";
        testDetail("Setup",failedStep + (!signal.aborted && error?.message ? " — " + error.message : ""));
        testDetail("Weights","—");
      }
      modelStatus.textContent = signal.aborted ? "Model setup stopped." : "Local model unavailable. You can still ask Pip or browse commands.";
    }finally{
      download = null;
      if(!model) modelButton.textContent = enableLabel;
      modelButton.disabled = false;
    }
  }

  pipModelAvailability(modelApi).then(status=>{
    if(alive.signal.aborted) return;
    testDetail?.("Variant",modelApi?.variant || "—");
    if(!["available","downloadable","downloading"].includes(status)){
      if(useWebLLM){
        modelRow.hidden = false;
        modelButton.hidden = true;
        const reason = {
          "assets-missing":"WebLLM’s download is unavailable on this site.",
          "gpu-limits":"This device’s WebGPU limits are too low for the local model."
        };
        modelStatus.textContent = (reason[status] || "WebLLM needs a WebGPU device.") + " Pip still works without it.";
        const limit = modelApi.failedLimit;
        testDetail("Setup",limit ?
          limitLabel[limit.name]+" needs "+limit.required.toLocaleString()+" · available "+(limit.available?.toLocaleString() ?? "unknown") :
          reason[status] || "WebGPU unavailable");
      }
      return;
    }
    modelRow.hidden = false;
    let preferred = false;
    if(!useWebLLM) try { preferred = localStorage.getItem(PIP_MODEL_KEY) === "1"; } catch {}
    if(status === "available" && preferred) enableModel();
    else if(useWebLLM){
      modelStatus.textContent = "First-time download. Questions stay in your browser.";
      testDetail("Setup","Ready to enable");
    }
    else modelStatus.textContent = status === "available" ? "Runs on this device" : "Your browser may need to download the model";
  });
  modelButton.addEventListener("click",()=>{
    if(busy) return;
    if(download){ download.abort(); return; }
    if(!model){ enableModel(); return; }
    model.destroy(); model = null;
    if(!useWebLLM) try { localStorage.removeItem(PIP_MODEL_KEY); } catch {}
    modelButton.textContent = enableLabel;
    modelStatus.textContent = "Local model disabled";
    testDetail?.("Setup","Disabled");
  });

  function resetConversation(){
    log.querySelectorAll(".money-questions-exchange").forEach(exchange=>exchange.remove());
    conversation = newConversation();
  }

  async function ask(value){
    const question = value.trim();
    if(!question || busy) return;
    const slash = readPipCommand(value);
    if(slash && (slash.help || !slash.command)){
      menu.show(slash.help ? "" : value);
      return;
    }
    menu.close();
    const scenario = currentScenario();
    if(conversation.household!==state || conversation.scenario!==scenario) resetConversation();
    const thread = conversation;
    const today = localDateStr();
    const opts = { household:state, lines:budgetLineItems(scenario), categories:state.categories || [], incomeLabels:incomeTargets,
      today, baseMonth:selectedMonth(today), yearWindow:selectedYearWindow(today), monthlyOf:line=>periodsOf(resolveSharedAmount(line,scenario),line.freq).monthly };
    const conversational = slash ? null : pipConversationReply(question,thread.lastSource);
    const budget = useWebLLM && !slash && !conversational ? answerPipBudgetTrial(question,opts,thread.budgetContext) : null;
    const builtIn = conversational || budget || (slash && answerPipCommand(slash.command,slash.args,opts,thread.context));
    let {answer,interpreted} = builtIn ? {answer:builtIn,interpreted:""} : answerPipQuestion(question,opts,thread.context,thread.clarification);
    const card = addExchange(question);
    input.value = "";

    let followAnswer = true;
    let answerMethod = conversational ? "Built-in reply" : interpreted ? "Local intent classifier" : "Built-in parser", answerDetail;
    if(budget) answerMethod = "Built-in budget calculation";
    if(!slash && answer.canInterpret && model){
      const working = append(card,"p","Working on your question…");
      log.scrollTop = log.scrollHeight;
      busy = true;
      send.disabled = true;
      testDetail?.("Last answer","Interpreting with WebLLM…");
      const started = performance.now();
      const result = await interpretPipQuestion(model,question,alive.signal,useWebLLM ? 30000 : undefined);
      const elapsed = seconds(performance.now()-started);
      busy = false;
      send.disabled = false;
      if(alive.signal.aborted) return;
      if(model.closed){
        model = null;
        modelButton.textContent = enableLabel;
        modelStatus.textContent = "WebLLM couldn’t finish. Enable it again to retry.";
        testDetail?.("Setup","Enable again to retry");
      }else modelStatus.textContent = readyLabel;
      if(thread.household!==state || thread.scenario!==currentScenario()){ resetConversation(); return; }
      const grounded = result.question && groundPipInterpretation(question,result.question,opts);
      if(grounded){
        const candidate = answerMoneyQuestion(grounded,opts,thread.context);
        if(candidate.source && !candidate.canInterpret){ answer = candidate; interpreted = grounded; }
      }
      const outcome = {timeout:"timed out",failed:"failed during inference"};
      answerMethod = interpreted ? "Interpreted by WebLLM · "+elapsed :
        "Built-in fallback · WebLLM "+(outcome[result.status] || "couldn’t match the question")+" · "+elapsed;
      if(result.status === "failed" && result.error){
        // The phone run is the only place the underlying error is visible: name it
        // in diagnostics and the console. "Failed during inference" cannot tell a
        // memory failure from a GPU failure or a question-format failure.
        console.error("WebLLM inference failed" + (result.error.stage ? " (" + result.error.stage + ")" : "") + ":", result.error.message);
        answerDetail = answerMethod + " — " + (result.error.stage ? result.error.stage + ": " : "") + result.error.message;
      }
      followAnswer = log.scrollHeight-log.scrollTop-log.clientHeight < 20;
      working.remove();
    }
    testDetail?.("Last answer",answerDetail || answerMethod);
    if(!conversational){
      thread.budgetContext = budget?.budgetContext || null;
      thread.clarification = answer.clarification || null;
      if(!thread.clarification){
        thread.context = answer.context || null;
        thread.lastSource = answer.source;
      }
    }
    const turn = {question,answer,interpreted,method:useWebLLM && !conversational ? answerMethod : ""};
    thread.messages.push(turn);
    if(thread.messages.length>PIP_HISTORY_LIMIT) thread.messages.shift();
    renderAnswer(card,turn);
    if(followAnswer) log.scrollTop = log.scrollHeight;
  }

  function addExchange(question){
    const exchange = append(log,"div",null,"money-questions-exchange");
    const bubble = append(exchange,"p",null,"money-question-text");
    append(bubble,"span","You: ","visually-hidden");
    bubble.append(document.createTextNode(question));
    const card = append(exchange,"div",null,"money-question-answer");
    const speaker = append(card,"div",null,"money-question-speaker");
    append(speaker,"span",null,"pip-avatar").setAttribute("aria-hidden","true");
    append(speaker,"span","Pip");
    const exchanges = log.querySelectorAll(".money-questions-exchange");
    if(exchanges.length > PIP_HISTORY_LIMIT) exchanges[0].remove();
    return card;
  }

  function renderAnswer(card,{answer,interpreted,method}){
    if(interpreted) append(card,"p","I read this as “"+interpreted+"”");
    if(method) append(card,"p",method);
    if(answer.title) append(card,"b",answer.title);
    append(card,"p",answer.detail);
    if(answer.rows?.length){
      const list = append(card,"dl");
      for(const row of answer.rows){
        const item = append(list,"div");
        append(item,"dt",row.label);
        append(item,"dd",row.value);
      }
    }
    if(answer.source){
      const button = append(card,"button",SOURCE_LABELS[answer.source.kind],"link-btn");
      button.type = "button";
      button.addEventListener("click",()=>{ nextSource = answer.source; close(); });
    }
    if(answer.commands){
      const button = append(card,"button","Browse commands","link-btn");
      button.type = "button";
      button.addEventListener("click",()=>{ menu.show(); input.focus({preventScroll:true}); });
    }
  }

  for(const turn of conversation.messages) renderAnswer(addExchange(turn.question),turn);

  form.addEventListener("submit",event=>{ event.preventDefault(); ask(input.value); });
  dialog.addEventListener("keydown",event=>{
    event.stopPropagation();
    if(event.key === "Escape"){ event.preventDefault(); close(); }
  });
  dialog.addEventListener("cancel",event=>{ event.preventDefault(); close(); });
  dialog.querySelector("[data-money-question-close]").addEventListener("click",close);
  document.body.append(dialog);
  pushActiveOverlay(()=>{
    alive.abort();
    model?.destroy();
    dialog.close();
    dialog.remove();
    if(nextSource) openSource(nextSource);
    else opener.focus({preventScroll:true});
  });
  dialog.showModal();
  log.scrollTop = log.scrollHeight;
  dialog.querySelector("[data-money-question-close]").focus();
}

export function wireMoneyQuestions(){
  const opener = document.getElementById("askPipBtn");
  opener.addEventListener("click",()=>openMoneyQuestions(opener));
}
