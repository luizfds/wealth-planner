import { openPurchaseCheck, purchaseCheckReply } from "./purchasecheck.js";
import { state, commit, onStateReplaced } from "../state.js";
import { scenarioModeName, scenarioModeCandidate, createScenarioInMode, deleteCreatedScenario } from "../calc/scenariomode.js";
import { setScenarioMode } from "./scenariomode.js";
import { answerMoneyQuestion, answerPipBudgetTrial, answerPipCommand, answerPipQuestion, groundPipInterpretation } from "../calc/moneyquestions.js";
import { pipConversationReply, readPipCommand } from "../calc/pipcommands.js";
import { currentScenario } from "../calc/engine.js";
import { householdYearBasis, periodsOf, resolveSharedAmount, selectedMonth, selectedYearWindow, yearStartOf } from "../calc/ledger.js";
import { incomeTargets } from "../calc/received.js";
import { localDateStr } from "../lib/format.js";
import { createPipModel, interpretPipQuestion, isDeviceLossError, pipModelAvailability } from "../lib/pipmodel.js";
import { clearPipConversation, loadPipConversation, pipConversationFingerprint, savePipConversation } from "../lib/pipconversation.js";
import { PIP_WEBLLM_KEY, WEBLLM_DOWNLOAD_SIZE, pipWebLLMEnabled, webllmProvider } from "../lib/pipwebllm.js";
import { overlayOpen, pushActiveOverlay, requestCloseActiveOverlay } from "../lib/overlaystack.js";
import { pipActionAnswer, pipGoalAnswer } from "../calc/pipactions.js";
import { needsTargetPct, setNeedsTarget } from "../calc/needstarget.js";
import { billsToConfirm, upcomingBills } from "../calc/bills.js";
import { dueAutoPays } from "../calc/autopay.js";
import { goalsOverview } from "../calc/savegoals.js";
import { fmtCurrency2 } from "../lib/format.js";
import { budgetLineItems, loggableBudgetLineItems } from "./expenses-lines.js";
import { billPaymentDefaults } from "./expenses-bills.js";
import { deleteTransaction } from "./expenses-transactions.js";
import { logSpendFromPip, logReceivedFromPip, undoReceivedFromPip, confirmBillFromPip, confirmAutoPayFromPip } from "./cashflowwiring.js";
import { showAccountsSubpage, showExpensesSubpage, showPage, showPlanSubpage } from "./nav.js";
import { applyPeriod } from "./period.js";
import { openFilteredTransactions } from "./spendingwiring.js";
import { wirePipCommandMenu } from "./pipcommandmenu.js";

// V4 slice 3: an answer about a place carries the way there, in the mock-up's words.
const SOURCE_LABELS = { transactions:"Show me transactions", budget:"Show me the budget", bills:"Show me bills",
  income:"Show me income", accounts:"Show me accounts", purchase:"Show me the purchase check",
  goals:"Show me goals", settings:"Show me the setting", scenarios:"Show me scenarios" };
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

function openSource(source){
  if(source.kind === "scenarioMode"){ setScenarioMode(source.name); return; }
  if(source.kind === "purchase") return openPurchaseCheck(source);
  if(source.kind === "transactions"){
    return openFilteredTransactions({ direction:source.direction || "out", from:source.from, to:source.to,
      line:source.line || "", category:source.category || "", account:source.account || "", text:source.text || "", merchant:source.merchant || "" });
  }
  if(source.kind === "accounts") return showPage("accounts");
  if(source.kind === "goals"){ showPage("plan"); return showPlanSubpage("goals", { replace:true }); }
  if(source.kind === "scenarios"){ showPage("plan"); return showPlanSubpage("scenarios", { replace:true }); }
  if(source.kind === "settings"){ showPage("settings"); return showAccountsSubpage("preferences", { replace:true }); }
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


// ---------------- Pip with hands (V4 slice 3) ----------------
// The household as the instruction parser sees it, gathered fresh at ask time and again
// at confirm time — a proposal made before an edit elsewhere must not write against a
// line, bill or target that has since moved.
function pipWaitingBills(today, scenario){
  var lines = loggableBudgetLineItems(scenario);
  var byKey = {};
  var add = function(b){
    var key = b.id + ":" + b.due;
    if(!byKey[key]) byKey[key] = b;
  };
  billsToConfirm(lines, state.transactions, today, state).forEach(function(b){
    add({ kind:"bill", id:b.id, what:b.what, due:b.due, amount:b.amount, card:b.card || "" });
  });
  upcomingBills(budgetLineItems(scenario), state.transactions, today, 14, state)
    .filter(function(b){ return b.days <= 7 && !b.card && !b.agent && !b.computed; })
    .forEach(function(b){ add({ kind:"bill", id:b.id, what:b.what, due:b.due, amount:b.amount, card:"" }); });
  var bills = Object.keys(byKey).map(function(key){
    var b = byKey[key];
    var item = lines.find(function(l){ return l.id === b.id; });
    var defaults = item ? billPaymentDefaults(item, b.due, today) : { account:"", paidOn:b.due };
    return { kind:"bill", id:b.id, what:b.what, due:b.due, amount:b.amount,
      paidOn:defaults.paidOn, account:b.card || defaults.account };
  });
  dueAutoPays(state, today).forEach(function(p){
    bills.push({ kind:"autopay", id:p.id, what:p.what, due:p.date, amount:p.amount, from:p.from, to:p.to });
  });
  return bills.sort(function(a, b){ return a.due < b.due ? -1 : a.due > b.due ? 1 : 0; });
}
function pipActionContext(today, scenario){
  var merchantLines = {};
  (state.transactions || []).forEach(function(t){
    if(!t || !t.what || !t.linkedExpenseId) return;
    var entry = merchantLines[t.what] || (merchantLines[t.what] = {});
    entry[t.linkedExpenseId] = (entry[t.linkedExpenseId] || 0) + 1;
  });
  return { today:today, lines:budgetLineItems(scenario), categories:state.categories || [],
    accounts:state.accounts || [], incomeTargets:incomeTargets(),
    bills:pipWaitingBills(today, scenario), needsTarget:needsTargetPct(state),
    scenarios:state.scenarios || [], baseline:state.baselineScenario || scenario,
    merchants:Object.keys(merchantLines).map(function(name){
      var best = Object.keys(merchantLines[name]).sort(function(a, b){
        return merchantLines[name][b] - merchantLines[name][a];
      })[0];
      return { name:name, lineId:best };
    }) };
}
// Undo closures for proposals confirmed this session, by proposal id. They are never
// saved with the conversation: after a reload a done card says what happened, and the
// record itself is undone where it lives (Transactions, Income, the setting).
const pipUndoers = new Map();
function deleteLoggedTransaction(id){
  var idx = (state.transactions || []).findIndex(function(t){ return t.id === id; });
  if(idx === -1) return false;
  deleteTransaction(idx);
  return !(state.transactions || []).some(function(t){ return t.id === id; });
}
// Runs one confirmed proposal through the sheet's own write path. Returns
// { message, undo } or { stale } when the household moved under the proposal.
function executePipProposal(proposal, today, scenario){
  var ctx = pipActionContext(today, scenario);
  if(proposal.kind === "spend"){
    if(proposal.lineId && !ctx.lines.some(function(l){ return l.id === proposal.lineId && !l.computed; }))
      return { stale:"That budget line isn't there any more, so I haven't logged anything. Ask me again and I'll set it up against what's there now." };
    var t = logSpendFromPip(proposal);
    if(!t) return { stale:"That couldn't be logged, so nothing was written." };
    return { message:"Logged " + fmtCurrency2.format(proposal.amount) +
        (proposal.lineName ? " to " + proposal.lineName : " as a one-off") + ".",
      undo:function(){ return deleteLoggedTransaction(t.id); } };
  }
  if(proposal.kind === "income"){
    if(!ctx.incomeTargets.some(function(t){ return t.key === proposal.target; }))
      return { stale:"That income line isn't there any more, so I haven't logged anything." };
    var rec = logReceivedFromPip(proposal);
    if(!rec) return { stale:"That couldn't be logged, so nothing was written." };
    return { message:"Logged " + fmtCurrency2.format(proposal.amount) + " received — " + proposal.targetLabel + ".",
      undo:function(){ undoReceivedFromPip(rec.id); return true; } };
  }
  if(proposal.kind === "bill"){
    var still = ctx.bills.some(function(b){
      return b.kind === "bill" && b.id === proposal.lineId && b.due === proposal.due && b.amount === proposal.amount;
    });
    if(!still) return { stale:"That bill isn't waiting any more — it may already be logged — so I haven't logged it again." };
    var bt = confirmBillFromPip(proposal);
    if(!bt) return { stale:"That couldn't be logged, so nothing was written." };
    return { message:"Logged " + proposal.what + " as paid — " + fmtCurrency2.format(proposal.amount) + ".",
      undo:function(){ return deleteLoggedTransaction(bt.id); } };
  }
  if(proposal.kind === "autopay"){
    var done = confirmAutoPayFromPip(proposal.autoPayId, proposal.date);
    if(!done) return { stale:"That automatic payment isn't waiting any more, so I haven't recorded anything." };
    return { message:"Recorded " + proposal.what + " as a transfer — " + fmtCurrency2.format(proposal.amount) + ".",
      undo:function(){ done.undo(); return true; } };
  }
  if(proposal.kind === "needsTarget"){
    if(needsTargetPct(state) !== proposal.from)
      return { stale:"The Essentials target has changed since I set this up — it's " + needsTargetPct(state) +
        "% now — so I haven't touched it. Ask me again with the share you want." };
    if(!setNeedsTarget(state, proposal.to)) return { stale:"That share couldn't be saved, so nothing changed." };
    commit(["needsTarget"]);
    return { message:"Essentials target set to " + proposal.to + "%.",
      undo:function(){
        if(needsTargetPct(state) !== proposal.to) return false;
        setNeedsTarget(state, proposal.from);
        commit(["needsTarget"]);
        return true;
      } };
  }
  if(proposal.kind === "scenario"){
    if(!createScenarioInMode(proposal.name))
      return { stale:"There's already a scenario called " + proposal.name + " now, so I haven't saved another." };
    commit(["scenarios", "home", "purchase", "invest", "scenarioMode", "activeScenario"]);
    return { message:"Saved “" + proposal.name + "” and opened it in scenario mode — Exit in the bar brings your household back.",
      undo:function(){
        if(!deleteCreatedScenario(proposal.name)) return false;
        commit(["scenarios", "home", "purchase", "invest", "scenarioChanges", "scenarioMode", "activeScenario"]);
        return true;
      } };
  }
  return { stale:"I don't know how to do that one yet, so nothing was written." };
}

function openMoneyQuestions(opener, prefill){
  if(overlayOpen() || document.querySelector("dialog[open]")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "app-dialog money-questions";
  dialog.setAttribute("aria-labelledby","moneyQuestionsTitle");
  dialog.innerHTML = '<div class="money-questions-head"><h2 id="moneyQuestionsTitle"><span class="pip-avatar" aria-hidden="true"></span>Ask Pip</h2>' +
    '<button type="button" class="icon-btn" data-money-question-close aria-label="Close Ask Pip">✕</button></div>' +
    '<p class="money-questions-private">Questions and answers stay on this device. Spending answers use logged spending after refunds.' +
    (scenarioModeName() ? ' You\'re viewing ' + scenarioModeName() + ' (what-if) — answers about logged money are your real household figures, and say so.' : '') + '</p>' +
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
  if(useWebLLM && (webllmDeviceUnsuitable || pipSessionStore?.getItem(PIP_WEBLLM_UNSUITABLE_KEY) === "1")){
    // This device already lost its GPU this session: do not offer the model again.
    webllmDeviceUnsuitable = true;
    modelRow.hidden = false;
    modelButton.hidden = true;
    modelStatus.textContent = "This device can’t run the local model. Pip still works without it.";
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
      modelStatus.textContent = signal.aborted ? "Model setup stopped." : "Local model unavailable. You can still ask Pip or browse commands.";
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
    // V4 slice 3: an instruction ("Log $42.50 groceries", "Confirm the water bill") is
    // read deterministically into a proposal before anything else — never by a model,
    // and nothing writes until its Confirm is tapped. A goal question is answered from
    // the same goalStatus figures Plan → Goals shows.
    const action = !slash ? (pipActionAnswer(question,pipActionContext(today,scenario)) ||
      pipGoalAnswer(question,goalsOverview(today).goals)) : null;
    const conversational = slash || action ? null : pipConversationReply(question,thread.lastSource);
    const purchase = !slash && !action && !conversational ? purchaseCheckReply(question,today) : null;
    const budget = !slash && !action && !conversational && !purchase ? answerPipBudgetTrial(question,opts,thread.budgetContext) : null;
    const builtIn = action || conversational || purchase || budget || (slash && answerPipCommand(slash.command,slash.args,opts,thread.context));
    // V4 slice 4: in scenario mode Pip says whose figures these are. Logged-spend
    // and goal answers are the real household; a log/confirm proposal writes there
    // too, and says so on the card before Confirm. Affordability and goal answers
    // gain the way into the what-if when there is one to open.
    const modeName = scenarioModeName();
    if(builtIn && modeName){
      if(builtIn.proposal && ["spend","income","bill","autopay"].indexOf(builtIn.proposal.kind) !== -1)
        builtIn.detail += " You're viewing " + modeName + " (what-if) — this writes to your real household (" + scenario + "), not the scenario.";
      else if(!builtIn.proposal)
        builtIn.detail += " (Viewing " + modeName + " — these are " + scenario + " figures, your household as it is.)";
    }
    if(builtIn && !modeName && (purchase || budget || (action && action.source && action.source.kind === "goals"))){
      const candidate = scenarioModeCandidate();
      if(candidate) builtIn.scenarioMode = { name: candidate };
    }
    let {answer,interpreted} = builtIn ? {answer:builtIn,interpreted:""} : answerPipQuestion(question,opts,thread.context,thread.clarification);
    const card = addExchange(question);
    input.value = "";

    let followAnswer = true;
    let answerMethod = conversational ? "Built-in reply" : interpreted ? "Local intent classifier" : "Built-in parser", answerDetail;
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
          modelStatus.textContent = "This device can’t run the local model. Pip still works without it.";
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
    if(action){
      // An instruction doesn't move the question thread's context.
    } else if(!conversational){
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
    if(answer.proposal) renderProposal(card,{answer});
    else if(answer.scenarioMode){
      const open = append(card,"button","Open in scenario mode — " + answer.scenarioMode.name,"link-btn pip-show-me");
      open.type = "button";
      open.setAttribute("data-pip-scenario-mode", answer.scenarioMode.name);
      open.addEventListener("click",()=>{ nextSource = { kind:"scenarioMode", name:answer.scenarioMode.name }; close(); });
      if(answer.source){
        const button = append(card,"button",SOURCE_LABELS[answer.source.kind],"link-btn pip-show-me");
        button.type = "button";
        button.addEventListener("click",()=>{ nextSource = answer.source; close(); });
      }
    }
    else if(answer.source){
      const button = append(card,"button",SOURCE_LABELS[answer.source.kind],"link-btn pip-show-me");
      button.type = "button";
      button.addEventListener("click",()=>{ nextSource = answer.source; close(); });
    }
    if(answer.commands){
      const button = append(card,"button","Browse commands","link-btn");
      button.type = "button";
      button.addEventListener("click",()=>{ menu.show(); input.focus({preventScroll:true}); });
    }
  }

  // A proposal card: the exact figures, one Confirm tap, then Undo and Show me.
  // The proposal's status rides in the saved conversation; its Undo closure doesn't
  // (pipUndoers), so a restored done card reports what happened without offering an
  // undo it can't honour.
  function renderProposal(card,turn){
    const proposal = turn.answer.proposal;
    const box = append(card,"div",null,"pip-proposal");
    const status = append(box,"p",null,"pip-proposal-status");
    status.setAttribute("role","status");
    const actions = append(box,"div",null,"pip-proposal-actions");
    const save = ()=>{
      if(conversation.household===state && conversation.scenario===currentScenario())
        savePipConversation(pipSessionStore,conversation,pipConversationFingerprint(state,conversation.scenario));
    };
    const button = (label,className,attrs)=>{
      const b = append(actions,"button",label,className);
      b.type = "button";
      for(const key of Object.keys(attrs || {})) b.setAttribute(key,attrs[key]);
      return b;
    };
    function paint(){
      actions.innerHTML = "";
      if(proposal.status === "pending"){
        status.textContent = "";
        const confirm = button(proposal.confirmLabel || "Confirm","btn btn-primary",{"data-pip-action-confirm":""});
        const cancel = button("Cancel","btn btn-ghost",{"data-pip-action-cancel":""});
        confirm.addEventListener("click",()=>{
          confirm.disabled = true; cancel.disabled = true;
          const result = executePipProposal(proposal,localDateStr(),currentScenario());
          if(result.stale){ proposal.status = "stale"; proposal.message = result.stale; }
          else{
            proposal.status = "done"; proposal.message = result.message;
            pipUndoers.set(proposal.id,result.undo);
          }
          save(); paint();
          log.scrollTop = log.scrollHeight;
        });
        cancel.addEventListener("click",()=>{
          proposal.status = "cancelled";
          proposal.message = "Cancelled — nothing was written.";
          save(); paint();
        });
        return;
      }
      status.textContent = proposal.message || (proposal.status === "done" ? "Done." : "");
      if(proposal.status === "done" && pipUndoers.has(proposal.id)){
        const undo = button("Undo","btn btn-ghost",{"data-pip-action-undo":""});
        undo.addEventListener("click",()=>{
          const ok = pipUndoers.get(proposal.id)();
          if(ok){
            pipUndoers.delete(proposal.id);
            proposal.status = "undone";
            proposal.message = "Undone — taken back out.";
          } else proposal.message = "That couldn't be undone from here — remove it where it lives.";
          save(); paint();
        });
      }
      if(proposal.status === "done" && proposal.source){
        const show = button(SOURCE_LABELS[proposal.source.kind] || "Show me","link-btn pip-show-me",{"data-pip-action-show":""});
        show.addEventListener("click",()=>{ nextSource = proposal.source; close(); });
      }
    }
    paint();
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
  // V4 slice 2: a figure's "Ask Pip about this" arrives pre-filled, unsent — the
  // person reads it, edits it, sends it. No Pip actions are built here (slice 3).
  if(prefill){ input.value = prefill; input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  else dialog.querySelector("[data-money-question-close]").focus();
}

export function openPipWithQuestion(opener, question){
  if(opener) openMoneyQuestions(opener, question);
}
export function wireMoneyQuestions(){
  const opener = document.getElementById("askPipBtn");
  opener.addEventListener("click",()=>openMoneyQuestions(opener));
  // V4 slice 3: Pip in the tab bar, centre — the same dialog, from everywhere. It is
  // not a page, so it never takes the active-tab mark; closing returns focus to it.
  const tab = document.getElementById("pipTabBtn");
  if(tab) tab.addEventListener("click",()=>openMoneyQuestions(tab));
  // "Ask about this" on a card: the context rides in as a pre-filled, unsent question
  // through the slice-2 seam.
  document.addEventListener("click",event=>{
    const btn = event.target.closest && event.target.closest("[data-ask-pip]");
    if(!btn) return;
    openPipWithQuestion(btn,btn.getAttribute("data-ask-pip") || "");
  });
}
