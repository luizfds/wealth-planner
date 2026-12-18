import { cashShortfallOptions, findCashShortfall, shortfallReview, SHORTFALL_DAYS } from "../calc/cashshortfall.js";
import { state, saveShortfallPlan } from "../state.js";
import { escapeAttr as esc } from "../lib/html.js";
import { fmtCurrency0, fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { showToast } from "../lib/toast.js";
import { budgetLineItems, transactionAccount } from "./expenses-lines.js";
import { offsetPlanningModel } from "./offsetplanner.js";

const money = amount => (Number.isInteger(amount) ? fmtCurrency0 : fmtCurrency2).format(amount);
const when = (date,today) => date === today ? "today" : "by " + fmtDate(date);

function shortfallModel(today){
  const detail = findCashShortfall(state,today,{ items:budgetLineItems(), accountOf:transactionAccount });
  const comparison = detail.gap ? (() => {
    const { sources,taxDelta } = offsetPlanningModel(today);
    return cashShortfallOptions(state,today,detail,sources,taxDelta);
  })() : { choices:[] };
  return { ...detail,comparison,review:shortfallReview(detail,comparison,today) };
}

function reviewText(review){
  if(review === "covered") return "The latest forecast stays at or above the account buffer.";
  if(review === "balance") return "Update the receiving account’s balance before using this reminder.";
  if(review === "buffer") return "Set a buffer for the receiving account before using this reminder.";
  if(review === "account") return "The receiving account is no longer available.";
  if(review === "source") return "The original funding account can no longer be verified for this transfer.";
  return "The amount or deadline has changed. Review the options before moving money.";
}

function fundingText({ reason,unknown }){
  if(reason === "payer") return "Confirm the paying account for " + unknown + " before comparing transfers.";
  if(reason === "commitment") return "Confirm pending payment amounts before comparing transfers.";
  if(reason === "balance") return "Update your funding account balances to check how much you can move.";
  if(reason === "buffer") return "Set a buffer on a funding account so its own payments stay covered.";
  if(reason === "eligible") return "Choose which accounts Pip can use in automatic suggestions.";
  return "The available funding accounts don’t have enough room after their bills, buffers and saved plans.";
}

function fundingForm(gap,comparison){
  const { choices,afterTax,beforeTax } = comparison;
  if(!choices.length) return '<p>' + esc(fundingText(comparison)) + '</p>' +
    '<button class="link-btn" type="button" data-go="' + (comparison.reason === "eligible" ? 'assets/Offsets' : comparison.reason === "payer" ? 'expenses/bills' : 'accounts') + '">' +
    (comparison.reason === "eligible" ? 'Review eligible accounts' : comparison.reason === "payer" ? 'Review bills' : 'Review accounts') + '</button>';
  const days = gap.costDays + ' day' + (gap.costDays === 1 ? '' : 's');
  return '<form data-shortfall-form data-account="' + esc(gap.account.id) + '" data-amount="' + gap.amount + '" data-due="' + esc(gap.deadline) + '">' +
    '<fieldset class="shortfall-sources"><legend>Where to move it from</legend>' + choices.map((choice,index) => {
      const cost = afterTax ? fmtCurrency2.format(choice.net) + ' after tax' : choice.gross != null ? fmtCurrency2.format(choice.gross) + ' before tax' : 'Interest cost unavailable';
      return '<label><input type="radio" name="source" value="' + esc(choice.account.id) + '"' + (index === 0 ? ' checked' : '') + '><span><strong>' + esc(choice.account.name) +
        '</strong><small>' + esc(cost) + ' · projected low ' + esc(money(choice.low)) + '</small></span></label>';
    }).join('') + '</fieldset><p class="planning-note">' +
    (choices.length > 1 && (afterTax || beforeTax) ? 'Lowest ' + (afterTax ? 'after-tax' : 'before-tax') + ' cost first. ' : '') +
    'Interest estimate if the money stays out for ' + esc(days) + '. Source balances protect ' + SHORTFALL_DAYS + ' days of spending and payments.</p>' +
    '<div class="planning-actions"><button class="btn btn-sm btn-primary" type="submit">Save reminder</button>' +
    '<button class="btn btn-sm btn-ghost" type="button" data-shortfall-action="dismiss">Dismiss</button></div></form>';
}

function fundingDetails(gap, comparison){
  return '<details class="today-funding-details"><summary>Transfer options</summary>' + fundingForm(gap, comparison) +
    (comparison.choices.length ? '' : '<div class="planning-actions"><button class="btn btn-sm btn-ghost" type="button" data-shortfall-action="dismiss">Dismiss</button></div>') +
    '</details>';
}

export function cashShortfallCardHtml(today){
  const { gap,saved,comparison,review } = shortfallModel(today);
  if(!gap && !saved) return "";
  const title = '<section id="homeShortfall" class="planning-panel shortfall-panel" data-home-card="lowbal" aria-labelledby="homeShortfallTitle">' +
    '<h2 class="section-title" id="homeShortfallTitle" tabindex="-1">Cover an upcoming shortfall</h2>';
  const gapText = gap ? '<p><strong>' + esc(gap.account.name) + '</strong> could fall below its ' + esc(money(Number(gap.account.buffer))) +
    ' buffer on ' + esc(fmtDate(gap.breach)) + (gap.cause ? ', when ' + esc(gap.cause) + ' is due.' : '.') +
    ' Move <strong>' + esc(money(gap.amount)) + ' ' + esc(when(gap.deadline,today)) + '</strong> to cover the projected low.</p>' : '';
  if(saved){
    const source = state.accounts.find(row => row.id === saved.sourceId)?.name;
    const destination = state.accounts.find(row => row.id === saved.targetId)?.name;
    const reminder = '<p><strong>' + (review ? 'Saved reminder' : 'Reminder saved') + '</strong> · ' + esc(money(saved.amount)) +
      (source && destination ? ' from ' + esc(source) + ' to ' + esc(destination) : '') + ' ' + esc(when(saved.due,today)) + '.</p>';
    return title + reminder + (review ? '<p class="shortfall-warning">' + esc(reviewText(review)) + '</p>' + gapText +
      (gap ? fundingDetails(gap,comparison) : '') : '<p class="planning-note">Make the transfer and log it in Transactions.</p>') +
      '<div class="planning-actions"><button class="btn btn-sm btn-ghost" type="button" data-shortfall-action="clear">Clear reminder</button></div></section>';
  }
  return title + gapText + fundingDetails(gap,comparison) + '</section>';
}

export function wireCashShortfall(refresh){
  const root = document.getElementById("homeSummary");
  const finish = message => {
    if(message) showToast(message);
    document.getElementById("homeShortfallTitle")?.focus({preventScroll:true});
  };
  root?.addEventListener("submit",event => {
    const form = event.target.closest("[data-shortfall-form]");
    if(!form) return;
    event.preventDefault();
    const today = localDateStr();
    const { gap,comparison } = shortfallModel(today);
    const sourceId = new FormData(form).get("source");
    if(!gap || gap.account.id !== form.dataset.account || gap.amount !== Number(form.dataset.amount) || gap.deadline !== form.dataset.due ||
      !comparison.choices.some(option => option.account.id === sourceId)){
      refresh(); finish("The forecast changed. Review the funding options."); return;
    }
    if(saveShortfallPlan({ status:"saved",targetId:gap.account.id,sourceId,breach:gap.breach,amount:gap.amount,due:gap.deadline,savedOn:today })) finish("Transfer reminder saved");
  });
  root?.addEventListener("click",event => {
    const button = event.target.closest("[data-shortfall-action]");
    if(!button) return;
    if(button.dataset.shortfallAction === "clear"){
      if(saveShortfallPlan(null)) finish("Transfer reminder cleared");
      return;
    }
    const { gap } = findCashShortfall(state,localDateStr(),{ items:budgetLineItems(), accountOf:transactionAccount });
    if(gap && saveShortfallPlan({ status:"dismissed",targetId:gap.account.id,breach:gap.breach,amount:gap.amount })) finish("Shortfall suggestion dismissed");
  });
}
