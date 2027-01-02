import { labHtml, wireLab, simulate, simulationSnapshot } from "./decisionlab.js";
import { state, onStateReplaced, storeMoneyDecision } from "../state.js";
import { fundingProgress, netForItems, allocationDecision, DECISION_HORIZONS, DECISION_PRIORITIES, decisionReview, decisionSnapshot, fundingCost, fundingOption, moneyDecisionQuestion } from "../calc/moneydecisions.js";
import { loanRateOn } from "../calc/property.js";
import { dailyBalance, forecastBalanceStatus, forecastInputs, forecastPaymentIssue, hasForecastBuffer } from "../calc/dailyforecast.js";
import { allocationRoom, eventPaymentSchedule } from "../calc/liquidity.js";
import { SPLIT_PURCHASE_KIND } from "../calc/purchasecheck.js";
import { parseImportDate } from "../calc/importparse.js";
import { cashReservations, goalStatus } from "../calc/savegoals.js";
import { addDays } from "../calc/weekrecap.js";
import { genId } from "../lib/ids.js";
import { escapeAttr as esc } from "../lib/html.js";
import { fmtCurrency0, fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { keepUi } from "../lib/keepui.js";
import { showToast } from "../lib/toast.js";
import { openOffsetEditor, earmarked, offsetComparison, offsetPlanningModel, sourceTiming } from "./offsetplanner.js";
import { transactionAccount } from "./expenses-lines.js";
import { showPage } from "./nav.js";

const money = amount => (Number.isInteger(amount) ? fmtCurrency0 : fmtCurrency2).format(amount);
const choices = { access:"Keep the money accessible", goal:"Reach a goal sooner", growth:"Long-term growth" };
const horizons = { 1:"Within a year", 3:"In one to four years", 5:"In five years or more" };
const date = value => value ? fmtDate(value, { year:true }) : "No date at the recorded pace";
const month = value => value ? new Intl.DateTimeFormat("en-AU",{ month:"short", year:"numeric", timeZone:"UTC" })
  .format(new Date(value + "-01T00:00:00Z")) : "No date at the recorded pace";
let editor = null;
onStateReplaced(() => { editor = null; });

function eligibleSources(model){
  return model.sources.filter(source => source.linked?.id && source.balance > 0 && !earmarked(source));
}

function comparison(draft, model){
  const today = model.today;
  const forecast=model.fullBudgetLiquidity || model.liquidity;
  const {minimum,room}=allocationRoom(forecast,cashReservations());
  if(draft.purchaseId){
    const project = state.projects.find(row => row.id === draft.purchaseId && row.kind === SPLIT_PURCHASE_KIND && !row.archived);
    if(!project) return null;
    const pending = eventPaymentSchedule(state, project, today).dated.filter(event => event.itemId);
    if(!pending.length) return null;
    const amount = Math.round(pending.reduce((sum,event) => sum - event.amount, 0) * 100) / 100;
    const rows = model.sources.filter(source => source.linked?.id && !earmarked(source)).flatMap(source => {
      const account = source.linked;
      if(forecastBalanceStatus(state,account,today) !== "current") return [];
      const input = forecastInputs(state,account,today,90,{ items:model.lines, accountOf:transactionAccount, commitmentsDueToday:true, usePaySchedules:true });
      const row = fundingOption(input,account,pending,project.id,today);
      if(!row) return [];
      return [{ ...row, key:account.id, title:account.name, amount, cashCost:fundingCost(source,pending,today,addDays(today,365)),
        ready:row.ready && room!=null && room>=0 && pending.every(event => event.date <= addDays(today,90)) }];
    });
    const priced = rows.filter(row => row.ready && row.cashCost != null).sort((a,b) => a.cashCost - b.cashCost);
    const recommended = priced[0];
    return { title:"Fund " + project.name, amount, rows,
      householdCash:minimum, recommendation:recommended?.key,
      reason:room==null?"Confirm household balances and goal reservations first.":room<0?
        "The scheduled payments leave a household reserve gap of "+money(-room)+". Review timing or reduce costs.":recommended ? recommended.title + " has the lowest estimated interest cost among options with a known rate and enough projected cash." :
        "Check balances, buffers, rates and payment dates to identify a funding option." };
  }

  if(!DECISION_PRIORITIES.includes(draft.priority) || !DECISION_HORIZONS.includes(draft.years)) return null;
  const source = eligibleSources(model).find(row => row.linked.id === draft.sourceId);
  if(!source) return null;
  const goal = state.savingsGoals.find(row => row.id === draft.goalId);
  const status = goal && goalStatus(goal,today);
  const liveTargets = model.targets.filter(row => !row.planned && row.linked?.id && !earmarked(row));
  const mortgage = model.targets.find(row => !row.planned && row.loan.id === draft.mortgageId);
  const offsets = offsetComparison({ ...model, targets:liveTargets },source,draft.amount,today,365);
  const offset = offsets.best || offsets.find(row => row.allocations.length && row.avoided > row.forgone);
  const timing = sourceTiming(model,source,draft.amount);
  const current = forecastBalanceStatus(state,source.linked,today) === "current";
  const buffered = hasForecastBuffer(source.linked);
  const input = current && buffered ?
    forecastInputs(state,source.linked,today,90,{ items:model.lines, accountOf:transactionAccount, commitmentsDueToday:true, usePaySchedules:true }) : null;
  const issue = input && forecastPaymentIssue(input);
  const sourceRoom = timing && input && !issue ?
    Math.min(timing.room, Math.max(0, dailyBalance({ ...input,today,days:90 }).lowest.balance - Number(input.buffer))) : null;
  const result = allocationDecision({ amount:draft.amount,today,minimum,
    reserve:model.liquidity.reserveTarget,source,sourceRoom,priority:draft.priority,years:draft.years,offset,
    goal:status?.tracked && !status.missing.length ? { ...status, monthly:goal.plannedMonthly ?? status.pace } : null,
    mortgage:mortgage ? { ...mortgage.loan,rate:loanRateOn(mortgage.loan,today) } : null });
  if(!result) return null;
  const names = { reserve:"Keep in " + source.name, offset:"Move into an offset",
    goal:"Set aside for " + (goal?.name || "the goal"), invest:"Invest the money", debt:"Make an extra mortgage repayment" };
  const needs = [];
  if(room==null) needs.push("Review household commitments and shared goal balances.");
  else needs.push("After projected payments and reserves · "+money(room)+" before this choice, using the full budget at current rates.");
  if(!current) needs.push("Update the balance for " + source.name + ".");
  if(!buffered) needs.push("Set a minimum balance for " + source.name + ".");
  if(issue?.label) needs.push("Confirm the paying account for " + issue.label + ".");
  if(issue?.issue === "commitment") needs.push("Add the missing amount for the upcoming property payment.");
  if(draft.priority === "goal" && (!status?.tracked || status.missing.length)) needs.push("Choose a goal with a linked savings balance to estimate its date.");
  return { ...result, needs, title:"Where should this money go?", rows:result.rows.map(row => ({
    ...row, key:row.kind, title:names[row.kind]
  })) };
}

function reviewItems(today, model){
  return (state.moneyDecisions || []).filter(row => !row.archived).map(saved => {
    if(saved.mode==="simulation"){
      const row=simulate(model,saved.draft).result.find(r=>r.label===saved.choice);
      const next=row?simulationSnapshot(row,saved.draft):null;
      return {saved,next,message:decisionReview(saved,next,today)};
    }
    const result = comparison(saved.draft,model);
    const row = result?.rows.find(option => option.key === saved.choice);
    const next = row ? decisionSnapshot(row,row.amount ?? saved.draft.amount) : null;
    const changedPick = saved.recommendation && result?.recommendation !== saved.recommendation;
    return { saved, next, message:decisionReview(saved,next,today) || (changedPick ? "Kit’s recommendation has changed." : "") };
  });
}

export function moneyDecisionAttention(today){
  if(!(state.moneyDecisions || []).some(row => !row.archived)) return null;
  return reviewItems(today,offsetPlanningModel(today)).find(row => row.message) || null;
}

export function moneyDecisionReply(question){
  const suggested = moneyDecisionQuestion(question);
  if(!suggested) return null;
  return { title:"Compare what to do with this money",
    detail:"Choose what matters most and I’ll show how your options affect cash, goals and interest.",
    source:{ kind:"moneyDecision", amount:suggested.amount } };
}

export function openDecisionLab(amount,saved){
  editor=null;
  renderMoneyDecisions();
  const form=document.querySelector("[data-lab]");
  if(!form) return;
  for(let node=form.parentElement;node;node=node.parentElement) if(node.tagName==="DETAILS") node.open=true;
  form.elements.cost.value=String(amount);
  if(saved){
    form.dataset.saved=saved.id;
    if(saved.draft.payId){
      form.elements.payId.value=saved.draft.payId;
      form.querySelector("details").open=true;
      if(!form.elements.payId.value){
        document.querySelector("[data-impact]").textContent="Saved income unavailable. Choose an active income and enter the reduction again.";
        return;
      }
      form.elements.salary.closest("label").hidden=true;
    }
    for(const key of ["cost","salary","scope","rate","cut"]) form.elements[key].value=saved.draft[key];
  }
  form.requestSubmit();
}

export async function openMoneyDecision(source = {}){
  if(await showPage("plan") === false) return;
  const saved = source.id && state.moneyDecisions.find(row => row.id === source.id && !row.archived);
  if(saved?.mode==="simulation") return openDecisionLab(saved.draft.cost,saved);
  const model = offsetPlanningModel(localDateStr());
  editor = { saved, draft:saved ? { ...saved.draft } : {
    purchaseId:source.purchaseId || "", sourceId:source.accountId || eligibleSources(model)[0]?.linked.id || "",
    amount:source.amount || "", goalId:"", mortgageId:"", priority:"", years:""
  }, compared:!!saved };
  renderMoneyDecisions();
  const heading = document.getElementById("moneyDecisionHeading");
  heading?.focus({ preventScroll:true });
  heading?.scrollIntoView({ block:"nearest" });
}

function choice(label,name,rows,value,empty){
  return '<label class="field"><span id="decision-label-' + name + '">' + label + '</span><select class="field-control" name="' + name +
    '" aria-labelledby="decision-label-' + name + '">' +
    '<option value="">' + empty + '</option>' + rows.map(row => '<option value="' + esc(row.id) + '"' +
      (String(row.id) === String(value) ? ' selected' : '') + '>' + esc(row.name) + '</option>').join("") + '</select></label>';
}

function editorHtml(draft, model){
  if(draft.purchaseId){
    const project = state.projects.find(row => row.id === draft.purchaseId);
    return '<h3 class="section-title">' + esc(project?.name || "Scheduled purchase") + '</h3>' +
      '<p class="planning-note">Compare the outstanding payments using each account’s next 90 days and the estimated interest cost over 12 months.</p>';
  }
  return '<form data-money-decision-form class="planning-fields">' +
    '<details class="work-fold decision-start"><summary>Help me choose a timeframe</summary>'+
    '<p class="work-note">Start with a priority and timeframe. You can change both before comparing.</p>'+
    '<div class="property-shortcuts">'+Object.entries({access:1,goal:3,growth:5}).map(([key,years])=>
      '<button type="button" class="btn btn-sm" data-start-priority="'+key+'" data-years="'+years+'">'+choices[key]+' · '+horizons[years]+'</button>').join("")+'</div></details>' +
    choice("Cash account","sourceId",eligibleSources(model).map(source => ({ id:source.linked.id,name:source.name })),draft.sourceId,"Choose an account") +
    '<label class="field">Amount ($)<input class="field-control" type="number" name="amount" min="0.01" step="0.01" inputmode="decimal" value="' + esc(draft.amount) + '" required></label>' +
    '<button type="button" class="link-btn work-link" data-check-offset>Check offset dates and interest for this amount</button>'+
    choice("What matters most?","priority",Object.entries(choices).map(([id,name]) => ({ id,name })),draft.priority,"Choose a priority") +
    choice("When might you need it?","years",Object.entries(horizons).map(([id,name]) => ({ id,name })),draft.years,"Choose a timeframe") +
    choice("Goal to compare","goalId",state.savingsGoals.map(goal => ({ id:goal.id,name:goal.name })),draft.goalId,"Optional") +
    choice("Mortgage to compare","mortgageId",model.targets.filter(row => !row.planned).map(row => ({ id:row.loan.id,name:row.name })),draft.mortgageId,"Optional") +
    '<button class="btn btn-primary" type="submit">Compare options</button></form>';
}

function optionDetails(row){
  if(row.kind === "goal") return money(row.amount) + " for the goal · " + month(row.originalDate) + " → " + month(row.goalDate);
  if(row.kind === "offset"){
    const placements = row.offset.allocations.map(entry => money(entry.amount) + " to " + entry.target.name).join(" + ");
    return placements + " · " + (row.offset.net == null ? money(row.offset.avoided - row.offset.forgone) +
      " estimated benefit before tax" : money(row.offset.net) + " estimated after-tax benefit in year one");
  }
  if(row.kind === "debt") return money(row.amount) + " extra payment · " + money(row.interest) + " estimated interest avoided before tax in year one";
  if(row.kind === "invest") return row.outcomes.map(point => point.rate + "% → " + money(point.value)).join(" · ");
  if(row.kind === "funding") return row.cashCost == null ? "Interest estimate needs an account rate" :
    money(row.cashCost) + " estimated interest cost over 12 months, before tax";
  return "Keep this amount available for other plans.";
}

function resultHtml(result, reviewedUntil, selected, funding){
  if(!result?.rows.length){
    return '<p class="forecast-coverage" role="status">' + (funding ?
      'No open payment comparison is available. Check the scheduled dates and record recent balances and buffers.' :
      'Choose a cash account, amount, priority and timeframe to compare.') + '</p>';
  }
  const why = result.recommendation ? '<strong>Kit’s pick · ' + esc(result.rows.find(row => row.key === result.recommendation).title) + '</strong>' :
    '<strong>What would make this clearer</strong>';
  return '<div class="decision-result"><p class="decision-recommendation" role="status">' + why + '<span>' + esc(result.reason) + '</span>' +
    (result.needs?.length ? '<span>' + esc(result.needs.join(" ")) + '</span>' : '') + '</p>' +
    '<form data-save-money-decision><fieldset><legend>Choose an option to save</legend><div class="decision-options">' +
    result.rows.map(row => '<label class="decision-option"><span class="decision-option-title"><input type="radio" name="choice" value="' + esc(row.key) + '"' +
      (row.key === selected && row.ready ? ' checked' : '') + (row.ready ? ' required' : ' disabled') + '><strong>' + esc(row.title) + '</strong></span>' +
      '<span>' + esc(row.cash == null ? "Cash forecast needs more information" : money(row.cash) +
        (funding ? " lowest in this account" : " lowest available household cash over 12 months")) + '</span>' +
      '<span>' + esc(optionDetails(row)) + '</span>' +
      (row.reserveGap ? '<span class="decision-gap">' + money(row.reserveGap) + ' below the ' + (funding ? 'account buffer' : 'household reserve') + '</span>' : '') +
      (!row.ready ? '<span class="decision-gap">Review cash coverage before acting</span>' : '') +
      (row.cashCost != null && row.cashCost !== 0 && ["goal","invest","debt"].includes(row.kind) ?
        '<span>' + money(row.cashCost) + ' estimated interest given up in year one, before tax</span>' : '') + '</label>').join("") + '</div></fieldset>' +
    (funding ? '<p class="planning-note">Based on the remaining scheduled payments. ' +
      (result.householdCash == null ? '' : 'Lowest projected household cash over 12 months · ' + money(result.householdCash) + '. ') +
      'Interest compares taking the cash from each account.</p>' :
      '<p class="planning-note">Investment values use three illustrative one-year returns before tax and fees. Goal dates use the planned contribution or recorded pace.</p>') +
    '<div class="planning-fields"><label class="field">Review on<input class="field-control" type="date" name="reviewOn" min="' + esc(localDateStr()) +
    '" value="' + esc(reviewedUntil) + '" required></label><button class="btn btn-primary" type="submit"' +
      (result.rows.some(row => row.ready) ? '' : ' disabled') + '>Save decision</button></div></form></div>';
}

export function renderMoneyDecisions(){
  const root = document.getElementById("moneyDecisions");
  if(!root) return;
  const today = localDateStr();
  const saved = state.moneyDecisions || [];
  const active = saved.filter(row => !row.archived);
  const archived = saved.filter(row => row.archived);
  const model = editor || active.length ? offsetPlanningModel(today) : null;
  const reviews = active.length ? reviewItems(today,model) : [];
  const result = editor && (editor.compared || editor.draft.purchaseId) ? comparison(editor.draft,model) : null;
  if(editor) editor.shown = result && JSON.stringify(result);
  const delta=(before,now)=>[
    ["Projected low",before.cash,now.cash],["Reserve gap",before.gap,now.gap],["Amount",before.amount,now.amount],["Annual cost or benefit",before.benefit,now.benefit]
  ].filter(([,a,b])=>Number.isFinite(a) && Number.isFinite(b) && a!==b)
    .map(([label,a,b])=>'<small>'+label+' · '+money(a)+' → '+money(b)+'</small>').join("");
  const row = ({ saved:record,message,next=null }) => '<li id="money-decision-' + esc(record.id) + '"><div><strong>' + esc(record.title) + '</strong>' +
    '<small>' + esc(record.option + " · " + money(record.snapshot.amount)+(record.choice==="Reduced hours"?" less per month":"")) + '</small>' +
    '<small>' + esc(message || "Review " + date(record.reviewOn)) + '</small>'+
    (next ? delta(record.snapshot,next) : "") +
    fundingStatus(record,today)+outcomeLog(record)+(!record.archived?outcomeForm(record):"")+'</div><div class="planning-actions">' +
    (record.archived ? '<button class="link-btn" type="button" data-restore-decision="' + esc(record.id) + '">Restore</button>' :
      '<button class="btn btn-sm" type="button" data-review-money-decision="' + esc(record.id) + '">Review decision</button>' +
      '<button class="link-btn" type="button" data-archive-decision="' + esc(record.id) + '">Archive</button>') + '</div></li>';

  keepUi(() => {
    root.innerHTML = '<section class="planning-panel money-decisions" aria-labelledby="moneyDecisionHeading"><div class="decision-header">' +
      '<h2 class="section-title" id="moneyDecisionHeading" tabindex="-1">Money decisions</h2>' +
      (editor ? '<button class="link-btn" type="button" data-close-money-decision>Close comparison</button>' :
        '<button class="btn btn-sm" type="button" data-start-money-decision>Compare options</button>') + '</div>' +
      (!editor ? '<div class="decision-shortcuts">'+
        [["dashboard/overview","purchaseCheckPanel","Can we afford a purchase?"],["plan/goals","detailedCashComparison","Where should spare cash go?"],
         ["properties","refinanceCheck","Should we refinance?"]].map(([go,id,label])=>
        '<button type="button" class="link-btn work-link" data-go="'+go+'" data-go-record="'+id+'">'+label+'</button>').join("")+'</div>'+
        labHtml(today) + '<details class="work-fold"><summary>More financial questions</summary>'+
        [["plan/goals","canBuyBody","Can we buy another property?"],
         ["plan/projections","projInvestRate","How would our wealth grow?"],["plan/retirement","retirementBody","Can we retire earlier?"],
         ["plan/scenarios","cashFlowForecastPanel","What if rates rise?"]].map(([go,id,label])=>
        '<button type="button" class="link-btn work-link" data-go="'+go+'" data-go-record="'+id+'">'+label+'</button>').join("")+'</details>' : '')+
      (editor ? editorHtml(editor.draft,model) + '<div data-money-decision-result>' +
        (editor.compared || editor.draft.purchaseId ? resultHtml(result,editor.reviewOn || (editor.saved?.reviewOn >= today ? editor.saved.reviewOn : addDays(today,30)),
          editor.choice || editor.saved?.choice || result?.recommendation,Boolean(editor.draft.purchaseId)) : '') + '</div>' +
        (editor.saved?.assumptions ? '<details id="moneyDecisionAssumptions"><summary>What you saved on ' + date(editor.saved.savedOn) +
          '</summary><p class="planning-note">' + esc(editor.saved.option + " · " + editor.saved.assumptions) + '</p><p class="planning-note">' +
          esc(editor.saved.reason) + '</p></details>' : '') :
        '') +
      (reviews.length ? '<ul class="decision-list">' + reviews.map(row).join("") + '</ul>' : '') +
      (archived.length ? '<details id="archivedMoneyDecisions"><summary>Archived decisions</summary><ul class="decision-list">' +
        archived.map(saved => row({ saved })).join("") + '</ul></details>' : '') + '</section>';
  });
}

export function wireMoneyDecisions(){
  const root = document.getElementById("moneyDecisions");
  wireLab(root,localDateStr,(previous,draft,row,reviewOn,reason)=>{
    const rec={...previous,id:previous?.id || genId("decision"),mode:"simulation",draft,choice:row.label,
      title:draft.cost?"Purchase comparison":"Work hours comparison",option:row.label,savedOn:localDateStr(),reviewOn,reason,snapshot:simulationSnapshot(row,draft)};
    if(storeMoneyDecision(rec,previous)){
      renderMoneyDecisions();
      showToast("Saved to Plan. No purchase recorded.");
    }else showToast("Check the review date and reopen the comparison.");
  });
  document.addEventListener("click", event => {
    const spare=event.target.closest("[data-compare-spare]");
    if(spare){
      const form=document.querySelector("[data-offset-form]");
      if(spare.hasAttribute("data-from-offset") && form){
        if(!form.reportValidity()) return;
        const source=eligibleSources(offsetPlanningModel(localDateStr())).find(r=>r.id===form.elements.source.value);
        if(!source){ showToast("Choose an eligible linked cash account first."); return; }
        openMoneyDecision({amount:form.elements.amount.valueAsNumber,accountId:source.linked.id});
      }else openMoneyDecision({amount:Number(spare.dataset.compareSpare)});
      return;
    }
    if(event.target.closest("[data-check-offset]")){
      const form=root.querySelector("[data-money-decision-form]");
      const source=eligibleSources(offsetPlanningModel(localDateStr())).find(r=>r.linked.id===form.elements.sourceId.value);
      if(!source || !form.elements.amount.reportValidity() || !form.elements.amount.valueAsNumber){
        showToast("Choose a cash account and enter an amount."); return;
      }
      openOffsetEditor(source.id,form.elements.amount.valueAsNumber);
      return;
    }
    const item = event.target.closest("[data-compare-funding], [data-open-money-decision]");
    if(item) openMoneyDecision({ purchaseId:item.dataset.compareFunding, id:item.dataset.openMoneyDecision });
  });
  root.addEventListener("click", event => {
    const preset=event.target.closest("[data-start-priority]");
    if(preset){
      const fields=preset.form.elements;
      fields.priority.value=preset.dataset.startPriority;
      fields.years.value=preset.dataset.years;
      const goal=fields.priority.value==="goal";
      if(goal && !fields.goalId.value && fields.goalId.options.length===2) fields.goalId.selectedIndex=1;
      fields.priority.dispatchEvent(new Event("input",{bubbles:true}));
      preset.closest("details").open=false;
      (goal && !fields.goalId.value ? fields.goalId : fields.amount).focus();
      return;
    }
    if(event.target.closest("[data-start-money-decision]")){ openMoneyDecision(); return; }
    if(event.target.closest("[data-close-money-decision]")){ editor = null; renderMoneyDecisions(); root.querySelector("[data-start-money-decision]")?.focus(); return; }
    const review = event.target.closest("[data-review-money-decision]");
    if(review){ openMoneyDecision({ id:review.dataset.reviewMoneyDecision }); return; }
    const archive = event.target.closest("[data-archive-decision], [data-restore-decision]");
    if(!archive) return;
    const rec = state.moneyDecisions.find(row => row.id === (archive.dataset.archiveDecision || archive.dataset.restoreDecision));
    if(rec && storeMoneyDecision({ ...rec, archived:!rec.archived },rec)) showToast(rec.archived ? "Decision restored" : "Decision archived");
  });
  root.addEventListener("input", event => {
    const form = event.target.closest("[data-money-decision-form], [data-save-money-decision]");
    if(!form || !editor) return;
    const fields = Object.fromEntries(new FormData(form));
    if(form.matches("[data-save-money-decision]")){
      editor.reviewOn = fields.reviewOn;
      editor.choice = fields.choice;
      return;
    }
    Object.assign(editor.draft,fields,{ years:Number(fields.years), amount:Number(fields.amount) });
    if(editor.compared){
      editor.compared = false;
      root.querySelector("[data-money-decision-result]").textContent = "Compare again with the updated choices.";
    }
  });
  root.addEventListener("submit", event => {
    const form = event.target;
    if(form.matches("[data-outcome]")){
      event.preventDefault();
      const rec=state.moneyDecisions.find(r=>r.id===form.dataset.outcome && !r.archived);
      const note=form.elements.note.value.trim(), amount=form.elements.actual.valueAsNumber;
      if(!rec || !note || !Number.isFinite(amount) || amount<0) return;
      const benefit=form.elements.metric.value==="benefit";
      const estimate=benefit?rec.snapshot.benefit:rec.snapshot.amount;
      if(!Number.isFinite(estimate)) return;
      const history=[rec.outcome,...(Array.isArray(rec.history)?rec.history:[])].filter(Boolean);
      const outcome={note,amount,date:localDateStr(),estimate,metric:benefit?benefitLabel(rec):rec.choice==="Reduced hours"?"Monthly pay reduction":"Amount",
        assumptions:[rec.savedOn,rec.option,rec.assumptions || rec.reason].filter(Boolean).join(" · ")};
      if(storeMoneyDecision({...rec,history,outcome},rec)){ renderMoneyDecisions(); showToast("Outcome saved. No transaction added."); }
      return;
    }
    if(!editor || !form.matches("[data-money-decision-form], [data-save-money-decision]")) return;
    event.preventDefault();
    if(form.matches("[data-money-decision-form]")){
      const fields = Object.fromEntries(new FormData(form));
      Object.assign(editor.draft,fields,{ years:Number(fields.years), amount:Number(fields.amount) });
      editor.compared = true;
      editor.choice = "";
      renderMoneyDecisions();
      root.querySelector("[data-money-decision-result]")?.scrollIntoView({ block:"nearest" });
      return;
    }
    const fields = Object.fromEntries(new FormData(form)), today = localDateStr();
    const result = comparison(editor.draft,offsetPlanningModel(today));
    if(!result || editor.shown !== JSON.stringify(result)){
      renderMoneyDecisions();
      showToast("Review the updated figures before saving.");
      return;
    }
    const row = result.rows.find(option => option.key === fields.choice);
    if(!row?.ready || parseImportDate(fields.reviewOn, "DMY") !== fields.reviewOn || fields.reviewOn < today) return;
    const previous = editor.saved;
    const record = { ...(previous?.outcome?{outcome:previous.outcome,history:previous.history}:{}), id:previous?.id || genId("decision"), mode:editor.draft.purchaseId ? "funding" : "cash",
      title:result.title, draft:{ ...editor.draft }, option:row.title, choice:row.key, snapshot:decisionSnapshot(row,row.amount ?? result.amount),
      recommendation:result.recommendation || "", assumptions:optionDetails(row), reason:result.reason, savedOn:today, reviewOn:fields.reviewOn };
    if(record.mode==="funding"){
      const project=state.projects.find(p=>p.id===record.draft.purchaseId);
      const itemIds=eventPaymentSchedule(state,project,today).dated.map(p=>p.itemId).filter(Boolean);
      record.fundingBaseline={itemIds,paid:netForItems(state.transactions,project.id,itemIds,today)};
    }
    if(storeMoneyDecision(record,previous)){
      editor = null;
      renderMoneyDecisions();
      root.querySelector("[data-start-money-decision]")?.focus({ preventScroll:true });
      showToast("Decision saved to Plan");
    }
  });
}
function fundingStatus(record,today){
  const status=fundingProgress(record,state.transactions,today);
  if(!status || record.archived) return "";
  const project=state.projects.find(p=>p.id===record.draft.purchaseId);
  if(!project || !record.fundingBaseline.itemIds.every(id=>project.items?.some(i=>i.id===id))) return '<small>Check the saved item links before comparing payments.</small>';
  return '<button type="button" class="link-btn work-link" data-go="expenses/trips" data-go-record="event-budget-'+esc(project.id)+'">'+
    money(status.change)+' net change in payments since '+date(record.savedOn)+' · '+
    (status.difference?money(Math.abs(status.difference))+(status.difference>0?" above":" below")+" estimate":"matches estimate")+'</button>';
}

function outcomeLog(record){
  const rows=[record.outcome,...(Array.isArray(record.history)?record.history:[])].filter(o=>o && Number.isFinite(o.estimate) && Number.isFinite(o.amount));
  if(!rows.length) return "";
  const entry=o=>{
    const delta=Math.round((o.amount-o.estimate)*100)/100;
    return '<div class="decision-observation"><small>Recorded '+esc(o.date)+' · '+esc(o.note)+'</small>'+
      '<strong>'+money(o.amount)+' actual vs '+money(o.estimate)+' estimated</strong>'+
      '<small>'+(delta?money(Math.abs(delta))+(delta>0?' above':' below')+' estimate':'Matches estimate')+
      ' · '+esc(o.metric || "Amount")+'</small>'+
      (o.assumptions?'<small>'+esc(o.assumptions)+'</small>':'')+'</div>';
  };
  return entry(rows[0])+(rows.length>1?'<details class="work-fold" data-outcome-history><summary>Earlier outcomes · '+(rows.length-1)+'</summary>'+
    rows.slice(1).map(entry).join("")+'</details>':'');
}

function benefitLabel(record){
  if(record.mode==="funding") return "Interest cost to first anniversary";
  return ["debt","offset"].includes(record.choice)?"Annual interest saving":"Annual opportunity cost";
}

function outcomeForm(record){
  const metrics=[["amount",record.choice==="Reduced hours"?"Monthly pay reduction":"Amount"]];
  if(Number.isFinite(record.snapshot.benefit) && record.snapshot.benefit>0) metrics.push(["benefit",benefitLabel(record)]);
  return '<details class="work-fold" data-outcome-editor><summary>Record outcome</summary><form class="planning-fields" data-outcome="'+esc(record.id)+'">'+
    '<label>What did you decide?<input class="field-control" name="note" maxlength="140" required></label>'+
    '<label>Compare with<select class="field-control" name="metric">'+metrics.map(([key,label])=>'<option value="'+key+'">'+label+' · '+money(record.snapshot[key])+'</option>').join("")+'</select></label>'+
    '<label>Actual amount ($)<input class="field-control" name="actual" type="number" inputmode="decimal" min="0" step=".01" required></label>'+
    '<button class="btn btn-sm" type="submit">Save outcome</button></form></details>';
}
