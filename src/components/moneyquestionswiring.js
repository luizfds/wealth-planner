import { state } from "../state.js";
import { answerMoneyQuestion, MONEY_QUESTIONS } from "../calc/moneyquestions.js";
import { currentScenario } from "../calc/engine.js";
import { householdYearBasis, periodsOf, resolveSharedAmount, selectedMonth, yearStartOf } from "../calc/ledger.js";
import { localDateStr } from "../lib/format.js";
import { overlayOpen, pushActiveOverlay, requestCloseActiveOverlay } from "../lib/overlaystack.js";
import { budgetLineItems } from "./expenses.js";
import { showExpensesSubpage } from "./nav.js";
import { applyPeriod } from "./period.js";
import { openFilteredTransactions } from "./spendingwiring.js";

const STARTERS = ["Spending this month", "Compare Lifestyle spending", "Lifestyle budget left", "Bills due soon"];
const SOURCE_LABELS = { transactions:"See transactions", budget:"Open Budget", bills:"Open Bills", income:"Open Income" };

function append(parent, tag, text, className){
  const node = document.createElement(tag);
  if(className) node.className = className;
  if(text) node.textContent = text;
  parent.append(node);
  return node;
}

function openSource(source){
  if(source.kind === "transactions"){
    return openFilteredTransactions({ direction:"out", from:source.from, to:source.to, line:source.line, category:source.category });
  }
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
    '<div class="money-questions-log" role="log" aria-label="Conversation" tabindex="0"></div>' +
    '<div class="money-questions-starters" role="group" aria-label="Example questions"></div>' +
    '<form class="money-questions-form"><label for="moneyQuestionInput" class="visually-hidden">Your question</label>' +
    '<input id="moneyQuestionInput" class="field-control" placeholder="Ask about spending, budget or bills" maxlength="240" required autocomplete="off">' +
    '<button type="submit" class="btn btn-primary">Ask</button></form>';
  const log = dialog.querySelector("[role=log]");
  const form = dialog.querySelector("form");
  const input = form.querySelector("input");
  const examples = dialog.querySelector(".money-questions-starters");
  let nextSource = null, context = null, household = state;
  const close = ()=>requestCloseActiveOverlay();

  function ask(value){
    const question = value.trim();
    if(!question) return;
    if(household !== state){ log.replaceChildren(); context = null; household = state; }
    const scenario = currentScenario();
    const today = localDateStr();
    const answer = answerMoneyQuestion(question,{ household:state, lines:budgetLineItems(scenario), categories:state.categories || [],
      today, baseMonth:selectedMonth(today), monthlyOf:line=>periodsOf(resolveSharedAmount(line,scenario),line.freq).monthly },context);
    context = answer.context || context;
    const exchange = append(log,"div",null,"money-questions-exchange");
    const bubble = append(exchange,"p",null,"money-question-text");
    append(bubble,"span","You: ","visually-hidden");
    bubble.append(document.createTextNode(question));
    const card = append(exchange,"div",null,"money-question-answer");
    const speaker = append(card,"div",null,"money-question-speaker");
    append(speaker,"span",null,"pip-avatar").setAttribute("aria-hidden","true");
    append(speaker,"span","Pip");
    append(card,"b",answer.title);
    append(card,"p",answer.detail);
    if(answer.rows.length){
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
    if(log.children.length > 12) log.firstElementChild.remove();
    input.value = "";
    input.focus({preventScroll:true});
    log.scrollTop = log.scrollHeight;
  }

  STARTERS.forEach((label,index)=>{
    const button = append(examples,"button",label,"chip");
    button.type = "button";
    button.addEventListener("click",()=>ask(MONEY_QUESTIONS[index]));
  });
  form.addEventListener("submit",event=>{ event.preventDefault(); ask(input.value); });
  dialog.addEventListener("keydown",event=>{
    event.stopPropagation();
    if(event.key === "Escape"){ event.preventDefault(); close(); }
  });
  dialog.addEventListener("cancel",event=>{ event.preventDefault(); close(); });
  dialog.querySelector("[data-money-question-close]").addEventListener("click",close);
  document.body.append(dialog);
  pushActiveOverlay(()=>{
    dialog.close();
    dialog.remove();
    if(nextSource) openSource(nextSource);
    else opener.focus({preventScroll:true});
  });
  dialog.showModal();
  dialog.querySelector("[data-money-question-close]").focus();
}

export function wireMoneyQuestions(){
  document.getElementById("page-expenses").addEventListener("click",event=>{
    const opener = event.target.closest("[data-money-questions]");
    if(opener) openMoneyQuestions(opener);
  });
}
