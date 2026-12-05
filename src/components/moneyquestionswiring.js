import { state } from "../state.js";
import { answerMoneyQuestion, answerPipCommand } from "../calc/moneyquestions.js";
import { pipConversationReply, readPipCommand } from "../calc/pipcommands.js";
import { currentScenario } from "../calc/engine.js";
import { householdYearBasis, periodsOf, resolveSharedAmount, selectedMonth, selectedYearWindow, yearStartOf } from "../calc/ledger.js";
import { incomeTargets } from "../calc/received.js";
import { localDateStr } from "../lib/format.js";
import { createPipModel, interpretPipQuestion, pipModelAvailability } from "../lib/pipmodel.js";
import { webllmProvider } from "../lib/pipwebllm.js";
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

function openSource(source){
  if(source.kind === "transactions"){
    return openFilteredTransactions({ direction:source.direction || "out", from:source.from, to:source.to,
      line:source.line || "", category:source.category || "", account:source.account || "", text:source.text || "" });
  }
  if(source.kind === "accounts") return showPage("accounts");
  if(source.month) applyPeriod(yearStartOf(householdYearBasis(),source.month),source.month);
  else if(source.kind === "bills") applyPeriod(null,"");
  showExpensesSubpage(source.kind);
  const target = document.getElementById("expensesSub-"+source.kind);
  target?.setAttribute("tabindex","-1");
  target?.focus({preventScroll:true});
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
  const menu = wirePipCommandMenu(dialog,input);
  const modelRow = dialog.querySelector(".money-questions-model");
  const modelButton = modelRow.querySelector("button");
  const modelStatus = modelRow.querySelector("[role=status]");
  // Spike (?webllm=1): WebLLM replaces the browser's built-in model as Pip's interpreter.
  // Default behaviour is untouched — without the param this is exactly the built-in path.
  const useWebLLM = /[?&]webllm=1\b/.test(location.search);
  const modelApi = useWebLLM ? webllmProvider() : globalThis.LanguageModel;
  if(useWebLLM) modelButton.textContent = "Enable WebLLM model";
  const alive = new AbortController();
  let model = null, busy = false;
  let nextSource = null, lastSource = null, context = null, household = state;
  const close = ()=>requestCloseActiveOverlay();

  async function enableModel(){
    modelButton.disabled = true;
    modelStatus.textContent = "Preparing your browser’s local model…";
    try{
      const ready = await createPipModel(modelApi,alive.signal,percent=>{
        modelStatus.textContent = "Downloading the local model · "+percent+"%";
      });
      if(alive.signal.aborted){ ready.destroy(); return; }
      model = ready;
      try { localStorage.setItem(PIP_MODEL_KEY,"1"); } catch {}
      modelButton.textContent = "Disable " + (useWebLLM ? "WebLLM model" : "local model");
      modelStatus.textContent = useWebLLM ? "WebLLM model ready · Qwen2.5-0.5B" : "Local model ready";
    }catch{
      modelStatus.textContent = "Local model unavailable. You can still ask Pip or browse commands.";
    }finally{ modelButton.disabled = false; }
  }

  pipModelAvailability(modelApi).then(status=>{
    if(alive.signal.aborted) return;
    if(!["available","downloadable","downloading"].includes(status)){
      // Spike: with ?webllm=1 say why instead of hiding the row — no WebGPU, no WebLLM,
      // and Pip still works without it. The built-in path keeps hiding the row as before.
      if(useWebLLM){
        modelRow.hidden = false;
        modelButton.disabled = true;
        modelStatus.textContent = "WebLLM needs WebGPU, which this browser doesn’t offer. Pip still works without it.";
      }
      return;
    }
    modelRow.hidden = false;
    let preferred = false;
    try { preferred = localStorage.getItem(PIP_MODEL_KEY) === "1"; } catch {}
    if(status === "available" && preferred) enableModel();
    else modelStatus.textContent = status === "available" ? "Runs on this device" : "Your browser may need to download the model";
  });
  modelButton.addEventListener("click",()=>{
    if(busy) return;
    if(!model){ enableModel(); return; }
    model.destroy(); model = null;
    try { localStorage.removeItem(PIP_MODEL_KEY); } catch {}
    modelButton.textContent = "Enable " + (useWebLLM ? "WebLLM model" : "local model");
    modelStatus.textContent = "Local model disabled";
  });

  async function ask(value){
    const question = value.trim();
    if(!question || busy) return;
    const slash = readPipCommand(value);
    if(slash && (slash.help || !slash.command)){
      menu.show(slash.help ? "" : value);
      return;
    }
    menu.close();
    if(household !== state){ log.replaceChildren(); context = null; lastSource = null; household = state; }
    const scenario = currentScenario();
    const today = localDateStr();
    const opts = { household:state, lines:budgetLineItems(scenario), categories:state.categories || [], incomeLabels:incomeTargets,
      today, baseMonth:selectedMonth(today), yearWindow:selectedYearWindow(today), monthlyOf:line=>periodsOf(resolveSharedAmount(line,scenario),line.freq).monthly };
    const conversational = slash ? null : pipConversationReply(question,lastSource);
    let answer = conversational || (slash ? answerPipCommand(slash.command,slash.args,opts,context) : answerMoneyQuestion(question,opts,context));
    let interpreted = "";
    if(!slash && answer.canInterpret && model){
      busy = true;
      input.readOnly = true;
      modelStatus.textContent = "Pip is working out your question…";
      const understood = await interpretPipQuestion(model,question,alive.signal);
      busy = false;
      input.readOnly = false;
      if(alive.signal.aborted || household !== state) return;
      modelStatus.textContent = "Local model ready";
      if(understood){
        const candidate = answerMoneyQuestion(understood,opts,context);
        if(candidate.source && !candidate.canInterpret){ answer = candidate; interpreted = understood; }
      }
    }
    context = answer.context || context;
    if(!conversational) lastSource = answer.source;
    const exchange = append(log,"div",null,"money-questions-exchange");
    const bubble = append(exchange,"p",null,"money-question-text");
    append(bubble,"span","You: ","visually-hidden");
    bubble.append(document.createTextNode(question));
    const card = append(exchange,"div",null,"money-question-answer");
    const speaker = append(card,"div",null,"money-question-speaker");
    append(speaker,"span",null,"pip-avatar").setAttribute("aria-hidden","true");
    append(speaker,"span","Pip");
    if(interpreted) append(card,"p","I read this as “"+interpreted+"”");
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
    if(log.children.length > 12) log.firstElementChild.remove();
    input.value = "";
    input.focus({preventScroll:true});
    log.scrollTop = log.scrollHeight;
  }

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
  dialog.querySelector("[data-money-question-close]").focus();
}

export function wireMoneyQuestions(){
  const opener = document.getElementById("askPipBtn");
  opener.addEventListener("click",()=>openMoneyQuestions(opener));
}
