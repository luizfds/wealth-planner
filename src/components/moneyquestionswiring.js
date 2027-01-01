import { openQuickLogSheet } from "./cashflowwiring.js";
import { recordReply } from "../calc/kitrecords.js";
import { openBalances } from "./balancesheet.js";
import { openPayments } from "./eventreview.js";
import { showDuplicates } from "./duplicates.js";
import { openDecisionLab, moneyDecisionReply, openMoneyDecision } from "./moneydecisions.js";
import { mountSplitPurchase, openScheduledPurchase, splitPurchaseReply } from "./splitpurchase.js";
import { openPurchaseCheck, purchaseCheckReply } from "./purchasecheck.js";
import { state, onStateReplaced } from "../state.js";
import { answerMoneyQuestion, answerPipBudgetTrial, answerPipCommand, answerPipQuestion, groundPipInterpretation } from "../calc/moneyquestions.js";
import { pipConversationReply, readPipCommand } from "../calc/pipcommands.js";
import { currentScenario } from "../calc/engine.js";
import { householdYearBasis, periodsOf, resolveSharedAmount, selectedMonth, selectedYearWindow, yearStartOf } from "../calc/ledger.js";
import { incomeTargets } from "../calc/received.js";
import { localDateStr, fmtCurrency0, fmtCurrency2 } from "../lib/format.js";
import { createPipModel, interpretPipQuestion, isDeviceLossError, pipModelAvailability } from "../lib/pipmodel.js";
import { clearPipConversation, loadPipConversation, pipConversationFingerprint, savePipConversation } from "../lib/pipconversation.js";
import { PIP_WEBLLM_KEY, WEBLLM_DOWNLOAD_SIZE, pipWebLLMEnabled, webllmProvider } from "../lib/pipwebllm.js";
import { overlayOpen, pushActiveOverlay, requestCloseActiveOverlay } from "../lib/overlaystack.js";
import { budgetLineItems } from "./expenses-lines.js";
import { showExpensesSubpage, showPage, showAssetsSubpage, showPlanSubpage } from "./nav.js";
import { applyPeriod } from "./period.js";
import { openFilteredTransactions } from "./spendingwiring.js";
import { wirePipCommandMenu } from "./pipcommandmenu.js";
import { paydayPipReply } from "./todayverdict.js";
import { openDetail } from "./searchwiring.js";
import { openGoalScenario } from "./savegoals.js";
import { goalStatus } from "../calc/savegoals.js";
import { monthlyGoalScenario } from "../calc/cashdecision.js";

const SOURCE_LABELS = { simulate:"Compare purchase timing", portfolio:"Open Shares", savingsGoals:"Review savings goals", duplicates:"Review possible duplicates", balances:"Update balances", eventLog:"Log event purchase", eventPayments:"Review payments", trips:"Open event budgets", payDraft:"Prepare pay change", moneyDecision:"Compare options in Plan", transactions:"See transactions", budget:"Open Budget", bills:"Open Bills", income:"Open Income", accounts:"Open Accounts", purchase:"Open purchase check", cashAccount:"See account forecast", goalScenario:"View scenario" };
const PIP_MODEL_KEY = "wealthPlanner.pipLocalModel";
// A device that lost its GPU mid-answer stays unsuitable for the session, so
// the re-enable loop never restarts — including after a page reload.
const PIP_WEBLLM_UNSUITABLE_KEY = "wealthPlanner.pipWebLLMUnsuitable";
let webllmDeviceUnsuitable = false;
const pipSessionStore = typeof sessionStorage !== "undefined" ? sessionStorage : null;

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

async function openSource(source){
  if(source.kind==="simulate"){
    if(await showPage("plan")===false) return;
    await showPlanSubpage("goals",{replace:true});
    openDecisionLab(source.amount);
    return;
  }
  if(source.kind==="portfolio" || source.kind==="savingsGoals"){
    const shares=source.kind==="portfolio";
    if(await showPage(shares?"assets":"plan")===false) return;
    return shares?showAssetsSubpage("Shares",{replace:true}):showPlanSubpage("goals",{replace:true});
  }
  if(source.kind==="balances") return openBalances();
  if(source.kind==="duplicates") return showDuplicates();
  if(source.kind==="eventLog" && [...state.projects,...state.trips].some(e=>e.id===source.id && !e.archived)) return openQuickLogSheet(source.id);
  if(source.kind==="eventPayments") return openPayments(source.id);
  if(source.kind==="payDraft"){
    if(!await showPage("expenses")) return;
    await showExpensesSubpage("income",{replace:true});
    const index=state.income.findIndex(r=>r.id===source.id && r.person===source.person && r.freq===source.freq);
    const selector='[data-section="income"][data-index="'+index+'"]';
    const row=document.querySelector(selector);
    if(!row) return;
    for(let node=row.parentElement;node;node=node.parentElement) if(node.tagName==="DETAILS") node.open=true;
    if(!row.classList.contains("open")) row.querySelector("[data-row-toggle]")?.click();
    const field=document.querySelector(selector+" .pay-change-amount");
    if(field){
      field.value=String(source.amount);
      field.focus();
      field.scrollIntoView({block:"center"});
      const date=document.querySelector(selector+" .pay-change-date");
      if(date){date.value=source.date || ""; date.required=true;}
    }
    return;
  }
  if(source.kind === "moneyDecision") return openMoneyDecision(source);
  if(source.kind === "cashAccount") return openDetail("account",source.id);
  if(source.kind === "goalScenario") return openGoalScenario(source.id, source.additional);
  if(source.kind === "purchase") return openPurchaseCheck(source);
  if(source.kind === "scheduledPurchase") return openScheduledPurchase(source.id);
  if(source.kind === "purchaseRecovery"){
    if(source.where === "property") return showPage("properties");
    showPage("expenses");
    return showExpensesSubpage("bills", { replace:true });
  }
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
onStateReplaced(() => {
  conversation = null;
  clearPipConversation(pipSessionStore);
});
function newConversation(){
  return { household:state, scenario:currentScenario(), messages:[], context:null, budgetContext:null, clarification:null, lastSource:null };
}

function goalReply(question, today, goalId){
  const match = question.match(/^(?:what if (?:we|i) |if (?:we|i) )(?:saved?|put away)\s+\$?([\d,]+(?:\.\d{1,2})?)\s+(?:more|extra)\s+(?:a month|per month|each month|monthly)\??$/i);
  if(!match) return null;
  const goals = state.savingsGoals.filter(goal => !goalId || goal.id === goalId)
    .map(goal => goalStatus(goal, today)).filter(goal => goal.tracked && !goal.missing.length && goal.left > 0);
  if(goals.length !== 1) return { title:"Choose a savings goal",
    detail:"Open a specific goal in Plan and use Ask Kit about this goal to compare its dates." };
  const goal = goals[0];
  const trial = monthlyGoalScenario(goal, Number(match[1].replaceAll(",","")), today);
  if(!trial) return { title:goal.name, detail:"I need a positive monthly amount and enough balance history to compare dates." };
  const month = value => value ? new Intl.DateTimeFormat("en-AU",{ month:"long", year:"numeric", timeZone:"UTC" })
    .format(new Date(value + "-01T00:00:00Z")) : "No date at this pace";
  const money = n => (Number.isInteger(n) ? fmtCurrency0 : fmtCurrency2).format(n);
  return { title:goal.name, detail:trial.scenario ? "At that pace, the goal could be ready in " + month(trial.scenario) + "." :
    "At that pace, the goal still has no projected date.",
    rows:[{ label:"At your recorded pace", value:month(trial.baseline) }, { label:"Extra each month", value:money(trial.additional) }],
    source:{ kind:"goalScenario", id:goal.id, additional:trial.additional } };
}

export function openMoneyQuestions(opener, context = {}){
  if(overlayOpen() || document.querySelector("dialog[open]")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "app-dialog money-questions";
  dialog.setAttribute("aria-labelledby","moneyQuestionsTitle");
  dialog.innerHTML = '<div class="money-questions-head"><h2 id="moneyQuestionsTitle"><span class="pip-avatar" aria-hidden="true"></span>Ask Kit</h2>' +
    '<button type="button" class="icon-btn" data-money-question-close aria-label="Close Ask Kit">✕</button></div>' +
    '<p class="money-questions-private">Questions and answers stay on this device. Spending answers use logged spending after refunds.</p>' +
    '<div class="money-questions-log" role="log" aria-label="Conversation" tabindex="0">' +
    '<p class="money-question-intro">Hi! What’s on your mind about your money?</p></div>' +
    '<div class="money-questions-model" hidden><button class="link-btn" type="button" data-pip-model>Enable local model</button><small role="status"></small></div>' +
    '<section id="pipCommands" class="pip-commands" aria-label="Kit commands" hidden><h3>Commands</h3>' +
    '<p class="visually-hidden" role="status"></p><ul></ul>' +
    '<div data-pip-no-commands hidden><p>No matching commands.</p><button type="button" class="link-btn">Show all commands</button></div></section>' +
    '<form class="money-questions-form"><button type="button" class="btn btn-ghost pip-command-toggle" data-pip-commands aria-label="Browse commands" ' +
    'aria-expanded="false" aria-controls="pipCommands" title="Browse commands (/)">/</button>' +
    '<label for="moneyQuestionInput" class="visually-hidden">Your question</label>' +
    '<input id="moneyQuestionInput" class="field-control" placeholder="Message Kit" maxlength="240" required autocomplete="off">' +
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
  if(useWebLLM && (webllmDeviceUnsuitable || pipSessionStore?.getItem(PIP_WEBLLM_UNSUITABLE_KEY) === "1")){
    // This device already lost its GPU this session: do not offer the model again.
    webllmDeviceUnsuitable = true;
    modelRow.hidden = false;
    modelButton.hidden = true;
    modelStatus.textContent = "This device can’t run the local model. Kit still works without it.";
    testDetail?.("Variant",modelApi?.variant || "—");
    testDetail?.("Setup","Device unsuitable — disabled for this session");
  } else testDetail?.("Setup","Checking device support");
  const modelName = useWebLLM ? "WebLLM model" : "local model";
  const enableLabel = "Enable " + modelName + (useWebLLM ? " · " + WEBLLM_DOWNLOAD_SIZE : "");
  const readyLabel = useWebLLM ? "WebLLM ready · runs on this device" : "Local model ready";
  modelButton.textContent = enableLabel;
  const alive = new AbortController();
  let model = null, download = null, busy = false;
  let nextSource = null;
  if(conversation?.household!==state || conversation.scenario!==currentScenario()){
    conversation = newConversation();
    // A reload loses the module-level conversation; the session copy brings
    // it back, messages and pending clarification included, when it is still
    // this household's conversation.
    const saved = loadPipConversation(pipSessionStore,pipConversationFingerprint(state,conversation.scenario));
    if(saved) Object.assign(conversation,saved);
  }
  const close = ()=>requestCloseActiveOverlay();
  if(useWebLLM) window.addEventListener("storage",event=>{
    if((event.key === PIP_WEBLLM_KEY || event.key === null) && !pipWebLLMEnabled()) close();
  },{signal:alive.signal});

  async function enableModel(){
    if(webllmDeviceUnsuitable) return;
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
      modelStatus.textContent = signal.aborted ? "Model setup stopped." : "Local model unavailable. You can still ask Kit or browse commands.";
    }finally{
      download = null;
      if(!model) modelButton.textContent = enableLabel;
      modelButton.disabled = false;
    }
  }

  if(!webllmDeviceUnsuitable) pipModelAvailability(modelApi).then(status=>{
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
        modelStatus.textContent = (reason[status] || "WebLLM needs a WebGPU device.") + " Kit still works without it.";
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
    clearPipConversation(pipSessionStore);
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
    const conversational = slash ? null : recordReply(question,today) || pipConversationReply(question,thread.lastSource);
    const contextual = !slash && !conversational ? paydayPipReply(question,today) || goalReply(question,today,context.goalId) : null;
    const additional=/^can (?:we|i) (?:spend|afford) (?:another |an extra )\$?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?) on [^?]+[?]?$/i.exec(question.trim());
    const extra=additional && Number(additional[1].replaceAll(",",""));
    const simulation=extra>0 && Number.isSafeInteger(Math.round(extra*100))?{
      title:"Forecast · Extra purchase",detail:"Compare "+fmtCurrency2.format(extra)+" now, half the amount or a three-month delay. Check that the purchase isn’t already included in your plan.",
      source:{kind:"simulate",amount:extra}}:null;
    const purchase = !slash && !conversational && !contextual ? splitPurchaseReply(question) || purchaseCheckReply(question,today) || simulation || moneyDecisionReply(question) : null;
    const budget = !slash && !conversational && !contextual && !purchase ? answerPipBudgetTrial(question,opts,thread.budgetContext) : null;
    const builtIn = conversational || contextual || purchase || budget || (slash && answerPipCommand(slash.command,slash.args,opts,thread.context));
    let {answer,interpreted} = builtIn ? {answer:builtIn,interpreted:""} : answerPipQuestion(question,opts,thread.context,thread.clarification);
    const card = addExchange(question);
    input.value = "";

    let followAnswer = true;
    let answerMethod = conversational ? "Built-in reply" : interpreted ? "Local intent classifier" : "Built-in parser", answerDetail;
    if(contextual) answerMethod = "Built-in planner calculation";
    if(purchase) answerMethod = "Built-in cash forecast";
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
        if(useWebLLM && result.status==="failed" && isDeviceLossError(result.error)){
          // The GPU gave up mid-answer: offering re-enable only repeats the
          // failure. The device stays unsuitable for the session; the real
          // error stays in Phone test details.
          webllmDeviceUnsuitable = true;
          try{ pipSessionStore?.setItem(PIP_WEBLLM_UNSUITABLE_KEY,"1"); }catch{}
          modelButton.hidden = true;
          modelStatus.textContent = "This device can’t run the local model. Kit still works without it.";
          testDetail?.("Setup","Device unsuitable — disabled for this session");
        }else{
          modelButton.textContent = enableLabel;
          modelStatus.textContent = "WebLLM couldn’t finish. Enable it again to retry.";
          testDetail?.("Setup","Enable again to retry");
        }
      }else modelStatus.textContent = readyLabel;
      if(thread.household!==state || thread.scenario!==currentScenario()){ resetConversation(); return; }
      const grounded = result.question && groundPipInterpretation(question,result.question,opts);
      if(grounded){
        const candidate = answerMoneyQuestion(grounded,opts,thread.context);
        if(candidate.source && !candidate.canInterpret){ answer = candidate; interpreted = grounded; }
      }
      const outcome = {timeout:"timed out",failed:"failed during inference"};
      const detailedMethod = interpreted ? "Interpreted by WebLLM · "+elapsed :
        "Built-in fallback · WebLLM "+(outcome[result.status] || "couldn’t match the question")+" · "+elapsed;
      // A failed model gets one plain line on the card; the method and the
      // real error stay in Phone test details, where they can be diagnosed.
      answerMethod = interpreted ? detailedMethod :
        (result.status==="failed" || result.status==="timeout") ?
          "The on-device model couldn’t run, so I used the built-in answers." : detailedMethod;
      if(result.status === "failed" && result.error){
        // The phone run is the only place the underlying error is visible: name it
        // in diagnostics and the console. "Failed during inference" cannot tell a
        // memory failure from a GPU failure or a question-format failure.
        console.error("WebLLM inference failed" + (result.error.stage ? " (" + result.error.stage + ")" : "") + ":", result.error.message);
        answerDetail = detailedMethod + " — " + (result.error.stage ? result.error.stage + ": " : "") + result.error.message;
      }else if(result.status==="failed" || result.status==="timeout"){
        answerDetail = detailedMethod;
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
    if(thread.household===state && thread.scenario===currentScenario()) savePipConversation(pipSessionStore,thread,pipConversationFingerprint(state,thread.scenario));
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
    append(speaker,"span","Kit");
    const exchanges = log.querySelectorAll(".money-questions-exchange");
    if(exchanges.length > PIP_HISTORY_LIMIT) exchanges[0].remove();
    return card;
  }

  function renderAnswer(card,{answer,interpreted,method}){
    if(interpreted) append(card,"p","I read this as “"+interpreted+"”");
    if(method) append(card,"p",method);
    const kind=answer.source?.kind;
    const label=["purchase","scheduledPurchase","cashAccount","goalScenario"].includes(kind)?"Forecast":
      ["moneyDecision","payDraft","eventLog","splitPurchase","duplicates"].includes(kind)?"Suggestion":
      ["transactions","eventPayments","balances"].includes(kind)?"Recorded activity":
      ["simulate","goalScenario"].includes(kind)?"Scenario estimate":
      ["portfolio","savingsGoals","budget","bills","income","accounts","trips"].includes(kind)?"Household records and calculations":
      answer.rows?.length?"Summary · check the underlying figures":"Kit guidance";
    if(label && !/^(Forecast|Calculated|Recorded|Suggestion)/.test(answer.title || "")) append(card,"small",label,"work-note");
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
    if(answer.source?.kind === "splitPurchase"){
      const checks = append(card,"div");
      mountSplitPurchase(checks,answer.source,()=>{ nextSource = { kind:"scheduledPurchase", id:answer.source.id }; close(); },
        where=>{ nextSource = { kind:"purchaseRecovery", where }; close(); });
    }else if(answer.source){
      const button = append(card,"button",SOURCE_LABELS[answer.source.kind],"link-btn");
      button.type = "button";
      button.addEventListener("click",()=>{ nextSource = answer.source; close(); });
      if(answer.source.kind==="purchase" && answer.source.amount>0){
        const compare=append(card,"button","Compare now, half or later","link-btn work-link");
        compare.type="button";
        compare.addEventListener("click",()=>{ nextSource={kind:"simulate",amount:answer.source.amount}; close(); });
      }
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
    else if(opener.isConnected) opener.focus({preventScroll:true});
  });
  dialog.showModal();
  log.scrollTop = log.scrollHeight;
  dialog.querySelector("[data-money-question-close]").focus();
  if(context.goalId) input.placeholder = "What if we saved more each month?";
  if(context.initialQuestion) ask(context.initialQuestion);
}

export function wireMoneyQuestions(){
  const opener = document.getElementById("askPipBtn");
  opener.addEventListener("click",()=>openMoneyQuestions(opener));
  document.getElementById("planScheduledPurchases").addEventListener("click",event => {
    const button = event.target.closest("[data-kit-purchase]");
    if(button) openMoneyQuestions(button,{ initialQuestion:"Can we plan a deposit and balance?" });
  });
  document.getElementById("savingsGoalsBody").addEventListener("click", event => {
    const button = event.target.closest("[data-pip-goal]");
    if(button) openMoneyQuestions(button, { goalId:button.dataset.pipGoal });
  });
}
